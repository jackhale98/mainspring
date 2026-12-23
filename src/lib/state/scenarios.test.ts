// SPDX-License-Identifier: GPL-2.0-or-later
// Which scenario is on screen, and what is kept of the choice (scenarios.svelte.ts).
import { describe, expect, it, vi } from 'vitest';
import type { ScenarioInfo } from '../../engine/protocol';
import { showing } from '../schedule/finish';
import { plan } from '../schedule/testing';
import { ScenarioState } from './scenarios.svelte';

const info = (id: string, parent: string | null, active = true): ScenarioInfo => ({
	id,
	name: id.toUpperCase(),
	parent,
	active,
});
const PLAN = info('plan', null);
const ACTUAL = info('actual', 'plan');

function world(list: ScenarioInfo[], shown: string, stored: Record<string, string> = {}) {
	const of = (id: string) => showing(plan([], { scenarios: list }), id);
	const app = {
		run: { lastGood: { result: of(shown) } },
		index: { scenarios: list },
		edits: { dispatch: vi.fn(async () => ({ status: 'applied' })) },
		inspector: { settingsRow: null, projectOpen: false },
		planKey: 'ws:1',
		fresh: false,
	};
	const store = new Map(Object.entries(stored));
	const storage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
	};
	const runner = { show: vi.fn() };
	const s = new ScenarioState(app as never, storage);
	return { s, app, store, runner };
}

describe('the scenario on screen', () => {
	it('is compared with the one above it, and edits are written for it', () => {
		const { s } = world([PLAN, ACTUAL], 'actual');
		expect([s.shown, s.baseline, s.writes]).toEqual(['actual', 'plan', 'actual']);
		expect(s.nameOf(s.shown)).toBe('ACTUAL');
	});
	it('is the plan itself for the top one: nothing to compare, and no prefix', () => {
		const { s } = world([PLAN, ACTUAL], 'plan');
		expect([s.shown, s.baseline, s.writes]).toEqual(['plan', null, null]);
	});
	it('is written with its prefix also when the scenario above it is not scheduled', () => {
		const { s } = world([info('plan', null, false), ACTUAL], 'actual');
		expect([s.list.length, s.baseline, s.writes]).toEqual([1, null, 'actual']);
	});

	it('is remembered per plan', () => {
		const { s, store, runner } = world([PLAN, ACTUAL], 'plan', {
			'mainspring.scenario.ws:1': 'actual',
		});
		s.use('ws:1', runner);
		expect(runner.show).toHaveBeenLastCalledWith('actual');
		s.use('ws:2', runner);
		expect(runner.show).toHaveBeenLastCalledWith(null);
		s.choose('plan');
		expect(store.get('mainspring.scenario.ws:1')).toBe('plan');
	});
});

describe('starting to track', () => {
	it('adds a scenario below the top one in one edit, and shows it', async () => {
		const { s, app, runner } = world([PLAN], 'plan');
		s.use('ws:1', runner);
		expect(await s.setBaseline('Actual', 'Baseline')).toBe(true);
		expect(app.edits.dispatch).toHaveBeenCalledWith(
			{ type: 'addScenario', id: 'actual', name: 'Actual', parent: 'plan', top: 'Baseline' },
			expect.anything(),
		);
		expect(runner.show).toHaveBeenLastCalledWith('actual');
	});
	it('takes a free id, and shows nothing new when the edit was refused', async () => {
		const { s, app, runner } = world([PLAN, info('actual', 'plan', false)], 'plan');
		s.use('ws:1', runner);
		app.edits.dispatch.mockResolvedValueOnce({ status: 'refused' });
		expect(await s.setBaseline('Actual', 'Baseline')).toBe(false);
		expect(app.edits.dispatch).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'actual2' }),
			expect.anything(),
		);
		expect(runner.show).toHaveBeenCalledTimes(1);
	});
	it('shows the way to start until there is something to compare', () => {
		const one = world([PLAN], 'plan');
		one.s.show();
		expect([one.s.open, one.app.inspector.projectOpen]).toEqual([false, true]);
		const two = world([PLAN, ACTUAL], 'actual');
		two.s.show();
		expect([two.s.open, two.app.inspector.projectOpen]).toEqual([true, false]);
	});
});
