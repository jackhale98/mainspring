// SPDX-License-Identifier: GPL-2.0-or-later
// What the plan's settings do with its baselines and scenarios (scenario-edits.ts).
import { describe, expect, it, vi } from 'vitest';
import type { ScenarioInfo } from '../../engine/protocol';
import { parseBaselines } from '../baselines/file';
import { showing } from '../schedule/finish';
import { plan } from '../schedule/testing';
import { scenariosStrings as S } from '../strings-scenarios';
import { harness } from './edits-testing';
import { addScenario, change, setBaseline } from './scenario-edits';
import { ScenarioState } from './scenarios.svelte';

const info = (id: string, parent: string | null, active = true): ScenarioInfo => ({
	id,
	name: id.toUpperCase(),
	parent,
	active,
});
const PLAN = info('plan', null);
const ACTUAL = info('actual', 'plan');

function world(list: ScenarioInfo[], shown: string) {
	const of = (id: string) => showing(plan([], { scenarios: list }), id);
	const app = {
		run: { lastGood: { result: of(shown) } },
		index: { scenarios: list },
		edits: { dispatch: vi.fn(async () => ({ status: 'applied' })) },
		inspector: { settingsRow: null, projectOpen: false },
		planKey: 'ws:1',
		fresh: false,
	};
	const store = new Map<string, string>();
	const storage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
	};
	const runner = { show: vi.fn() };
	const s = new ScenarioState(app as never, storage);
	return { s, app: { ...app, scenarios: s }, runner };
}

describe('a new scenario', () => {
	it('is below the one on screen, with an id made from its name, and is shown', async () => {
		const { s, app, runner } = world([PLAN, ACTUAL], 'actual');
		s.use('ws:1', runner);
		expect(await addScenario(app as never, ' 2. Zwei Wochen später! ')).toBeNull();
		expect(app.edits.dispatch).toHaveBeenCalledWith(
			{
				type: 'addScenario',
				id: 'zwei_wochen_spater',
				name: '2. Zwei Wochen später!',
				parent: 'actual',
			},
			expect.anything(),
		);
		expect(runner.show).toHaveBeenLastCalledWith('zwei_wochen_spater');
	});
	it('takes a free id, and shows nothing new when the edit was refused', async () => {
		const { s, app, runner } = world([PLAN, { ...info('late', 'plan', false), name: 'X' }], 'plan');
		s.use('ws:1', runner);
		app.edits.dispatch.mockResolvedValueOnce({ status: 'refused' });
		expect(await addScenario(app as never, 'Late')).toBe(S.failed);
		expect(app.edits.dispatch).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'late2' }),
			expect.anything(),
		);
		expect(await addScenario(app as never, 'x')).toBe(S.taken);
		expect(runner.show).toHaveBeenCalledTimes(1);
	});
});

describe('a new baseline', () => {
	it('is refused while the schedule on screen is not the text’s', async () => {
		const { app } = world([PLAN], 'plan');
		Object.assign(app, { workspace: {}, run: { ...app.run, pending: true } });
		expect(await setBaseline(app as never, 'B')).toBe(S.wait);
		Object.assign(app, { run: { ...app.run, pending: false, outdated: true } });
		expect(await setBaseline(app as never, 'B')).toBe(S.errors);
		expect(app.edits.dispatch).not.toHaveBeenCalled();
	});
	it('goes in the file beside the plan without a run, and is compared with', async () => {
		const h = harness();
		const [scenarios, app] = [{ compare: vi.fn(), baselines: [] }, { run: null as unknown }];
		h.runner.subscribe((run) => void (app.run = run));
		const host = { ...app, edits: h.edits, workspace: h.ws, index: null, scenarios } as never;
		const now = () => Object.assign(host, { run: app.run }) as never;
		await h.finish(plan([['b', { start: 0, end: 600 }]]));
		const all = () => parseBaselines(h.text('plan.baselines.tji'));
		expect(await setBaseline(now(), 'First')).toBeNull();
		const id = all()[0]?.id ?? '';
		expect(scenarios.compare).toHaveBeenCalledWith(`baseline:${all()[0]?.id}`);
		expect(all().map((b) => [b.name, b.tasks.map((x) => x.id)])).toEqual([['First', ['b']]]);
		await h.shown();
		expect(h.client.requests).toHaveLength(1);

		expect(await setBaseline(now(), 'first')).toBe(S.taken);
		expect(await change(now(), { type: 'renameBaseline', id, name: 'Approved' })).toBeNull();
		expect(all().map((b) => b.name)).toEqual(['Approved']);
		expect(await change(now(), { type: 'deleteBaseline', id })).toBeNull();
		expect(all()).toEqual([]);
		h.dispose();
	});
});
