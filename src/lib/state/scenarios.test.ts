// SPDX-License-Identifier: GPL-2.0-or-later
// Which scenario is on screen, and what is kept of the choice (scenarios.svelte.ts).
import { describe, expect, it, vi } from 'vitest';
import type { Baseline } from '../baselines/file';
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
		expect([s.shown, s.reference?.id ?? null, s.writes]).toEqual(['actual', 'plan', 'actual']);
		expect(s.nameOf(s.shown)).toBe('ACTUAL');
	});
	it('is the plan itself for the top one: nothing to compare, and no prefix', () => {
		const { s } = world([PLAN, ACTUAL], 'plan');
		expect([s.shown, s.reference?.id ?? null, s.writes]).toEqual(['plan', null, null]);
	});
	it('is written with its prefix also when the scenario above it is not scheduled', () => {
		const { s } = world([info('plan', null, false), ACTUAL], 'actual');
		expect([s.list.length, s.reference?.id ?? null, s.writes]).toEqual([1, null, 'actual']);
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

const B = (id: string, name: string): Baseline => {
	const at = { from: 0, to: 0 };
	return { id, name, at: 0, tasks: [], ...at, nameAt: at };
};

describe('what it is compared with', () => {
	const at = (s: ScenarioState) => s.reference && `${s.reference.kind}:${s.reference.id}`;

	it('is the newest baseline without a scenario above, else what was chosen, else nothing', () => {
		const { s, store } = world([PLAN, ACTUAL], 'plan');
		expect(at(s)).toBeNull();
		s.baselines = [B('b1', 'First'), B('b2', 'Second')];
		expect(at(s)).toBe('baseline:b2');
		// By its time, as a merge can put an older one last.
		s.baselines = [
			{ ...B('b2', 'Second'), at: 9 },
			{ ...B('b1', 'First'), at: 3 },
		];
		expect(at(s)).toBe('baseline:b2');
		s.compare('baseline:b1');
		expect([at(s), s.reference?.name]).toEqual(['baseline:b1', 'First']);
		s.compare('scenario:actual');
		expect(at(s)).toBe('scenario:actual');
		s.compare('none');
		expect(at(s)).toBeNull();
		expect(store.get('mainspring.compare.ws:1')).toBe('none');
	});
	it('is the choice by itself when the one chosen is gone, or is the one on screen', () => {
		const { s } = world([PLAN, ACTUAL], 'actual');
		s.baselines = [B('b1', 'First')];
		s.compare('baseline:b7');
		expect(at(s)).toBe('scenario:plan');
		s.compare('scenario:actual');
		expect(at(s)).toBe('scenario:plan');
	});
	it('is remembered per plan', () => {
		const { s, runner } = world([PLAN, ACTUAL], 'actual', { 'mainspring.compare.ws:1': 'none' });
		s.use('ws:1', runner);
		expect(at(s)).toBeNull();
		s.use('ws:2', runner);
		expect(at(s)).toBe('scenario:plan');
	});
});

it('is managed in the plan’s settings', () => {
	const { s, app } = world([PLAN], 'plan');
	s.manage();
	expect([app.inspector.settingsRow, app.inspector.projectOpen]).toEqual(['set-baseline', true]);
	s.manage('set-scenarios');
	expect(app.inspector.settingsRow).toBe('set-scenarios');
});
