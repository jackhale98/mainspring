// SPDX-License-Identifier: GPL-2.0-or-later
// Where an edit goes while no schedule has the chosen scenario yet (`ScenarioState.target`): the real
// dispatcher, runner and text, with results only when the test gives them. It must never be the baseline.
import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectInfo, ScenarioInfo } from '../../engine/protocol';
import { harness, memoryStorage } from './edits-testing';
import { addScenario } from './scenario-edits';
import { ScenarioState } from './scenarios.svelte';

const plan = (header: string): string =>
	`project p "P" 2026-01-05 +1m {\n${header}}\nresource r "R"\ntask a "A" {\n  effort 2d\n  allocate r\n}\n`;
const BOTH = '  scenario plan "Baseline" { scenario actual "Actual" }\n';
const info = (id: string, name: string, parent: string | null): ScenarioInfo => ({
	id,
	name,
	parent,
	active: true,
});
const project = (scenarios: ScenarioInfo[]) =>
	({
		start: '2026-01-05T00:00:00Z',
		end: '2026-02-05T00:00:00Z',
		timezone: 'UTC',
		scenarios,
	}) as unknown as ProjectInfo;
const PLAN = info('plan', 'Baseline', null);

let done: () => void = () => undefined;
afterEach(() => done());

function world(text: string, chosen?: string) {
	const storage = memoryStorage();
	if (chosen !== undefined) storage.setItem('mainspring.scenario.k', chosen);
	const app = {
		index: null as unknown,
		run: null as unknown,
		edits: null as unknown,
		planKey: 'k',
		fresh: false,
		inspector: {},
	};
	const s = new ScenarioState(app as never, storage);
	const h = harness(
		{ entry: 'plan.tjp', files: { 'plan.tjp': text } },
		{ target: () => s.target() },
	);
	h.runner.subscribe((run) => {
		app.run = run;
		app.index = run.index;
	});
	app.edits = h.edits;
	s.use('k', h.runner);
	done = () => h.dispose();
	const effort = async (): Promise<string> => {
		const label = { text: 'Size', approx: false };
		const i = { type: 'setAttr', task: 'a', attr: 'effort', value: '9d' } as const;
		const o = await h.edits.dispatch(i, { label });
		expect(o.status).toBe('applied');
		return h.text();
	};
	return { h, s, app, effort };
}

describe('an edit before the schedule has the chosen scenario', () => {
	it('goes to a new scenario right after it is added', async () => {
		const w = world(plan(''));
		await w.h.finish({ project: project([PLAN]) });
		expect(await addScenario({ ...w.app, scenarios: w.s } as never, 'Actual')).toBeNull();
		expect(await w.effort()).toContain('  effort 2d\n  actual:effort 9d\n');
		expect(w.h.edits.toasts.map((t) => t.text)).toContain('Size (Actual)');
	});
	it('goes to the scenario chosen last time in a plan without a result', async () => {
		expect(await world(plan(BOTH), 'actual').effort()).toContain('  actual:effort 9d\n');
	});
	it('goes to the plan when it was chosen, or when the choice is no longer in the text', async () => {
		for (const [text, chosen] of [
			[plan(BOTH), 'plan'],
			[plan(''), 'actual'],
		] as const) {
			expect(await world(text, chosen).effort()).toContain('{\n  effort 9d\n');
			done();
		}
	});
});
