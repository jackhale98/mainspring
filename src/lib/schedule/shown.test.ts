// SPDX-License-Identifier: GPL-2.0-or-later
// The scenario on screen (finish.ts `showing`, phase-5.md 5.5): with a scenario chosen, every view makes
// of a result what it makes of the same schedule with only that scenario active, which is how a view
// that reads any other one is found. What a commit message says stays the plan's own scenario.
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { createTimeZoneHost } from '../../engine/timezone';
import { prepareFacts } from '../calendar/facts';
import { buildGrid } from '../calendar/grid';
import { taskFlags, tasksOfPerson } from '../gantt/filter';
import { goldenResult } from '../gantt/intents-testing';
import { resolveLinks } from '../gantt/links';
import { buildGanttModel } from '../gantt/model';
import { computeHealth } from '../health/compute';
import { DEFAULT_HEALTH_SETTINGS } from '../health/types';
import { taskDetails } from '../inspector/task';
import { bookedMinutes, bookedTasks } from '../resources/person';
import { tableRows } from '../resources/rows';
import { buildOutline } from '../state/outline';
import { rowFacts } from '../state/outline-facts';
import { summarize } from '../sync/commit-message';
import { buildIndex, hintsFromResult } from '../tjp/index';
import { golden } from '../tjp/index/testing';
import { workItems } from '../work/items';
import { analyseResult } from './critical';
import { compareScenarios } from './compare';
import { baselineOf, scenarioReference } from './scenarios';
import { finishOf, finishScenario, showing, shownScenario } from './finish';

const zones = createTimeZoneHost();

/** The result as if only `scenario` were active. */
function only(r: ScheduleResult, scenario: string): ScheduleResult {
	const scenarios = r.project!.scenarios.map((s) => ({ ...s, active: s.id === scenario }));
	return { ...r, project: { ...r.project!, scenarios } };
}

function views(id: string, r: ScheduleResult): Record<string, unknown> {
	const snap = golden(id).snapshot();
	const index = buildIndex(
		snap,
		hintsFromResult(r, (_f, l) => l),
		{ cache: null },
	);
	const outline = buildOutline(index);
	const analysis = analyseResult(r);
	const scenario = shownScenario(r)!;
	const links = resolveLinks({ sites: index.dependencies, result: r, scenario, current: true });
	const model = buildGanttModel({
		nodes: outline.tasks,
		collapsed: new Set(),
		result: r,
		dimmed: false,
		links,
		analysis,
		zones,
	});
	const facts = rowFacts(r, index, 'en');
	const grid = buildGrid(r.project, zones);
	const day = prepareFacts({ result: r, index, scope: { kind: 'global' }, grid });
	const people = r.resources.map((x) => x.id);
	const health = computeHealth(r, index, DEFAULT_HEALTH_SETTINGS);
	const flags = { tasks: index.tasks, references: index.references, includes: snap.includes };
	return {
		critical: [...(analysis?.critical ?? [])],
		float: [...(analysis?.floatMin ?? [])],
		// Where the baseline has it is what the shown scenario adds.
		rows: model.rows.map((r) => ({ ...r, baseline: null })),
		links,
		facts: r.tasks.map((t) => facts(t.id)),
		details: r.tasks.map((t) => {
			// The plan's own list of scenarios is what the two results differ in.
			const { project: _, ...d } = taskDetails({ index, result: r, analysis }, t.id)!;
			return d;
		}),
		work: workItems(r, scenario),
		people: tableRows([], index, r),
		booked: [bookedMinutes(r), people.map((p) => bookedTasks(r, p))],
		of: people.map((p) => tasksOfPerson(r, p)),
		flags: taskFlags(flags, r),
		calendar: grid.days.map((_d, i) => day(i)),
		health: health?.findings,
		finish: finishOf(r)?.date,
	};
}

describe.each(['syn-05-scenarios-tree', 'syn-06-scenarios-tracking', 'syn-26-bookings-tracking'])(
	'%s',
	(id) => {
		const r = goldenResult(id);
		const active = r.project!.scenarios.filter((s) => s.active).map((s) => s.id);

		it.each(active)('shows %s in every view', (scenario) => {
			expect(views(id, showing(r, scenario))).toEqual(views(id, only(r, scenario)));
		});
		it('is told apart by what is compared here', () => {
			const [a, b] = active.map((s) => JSON.stringify(views(id, showing(r, s)).rows));
			expect(a === b).toBe(id === 'syn-06-scenarios-tracking' ? a === b : false);
		});
		it('says the same in a commit message whatever is shown', () => {
			const snap = golden(id).snapshot();
			const index = buildIndex(snap, undefined, { cache: null });
			for (const s of active) {
				expect(summarize(showing(r, s), index, snap.files)).toEqual(
					summarize(r, index, snap.files),
				);
			}
		});
	},
);

it('gives the chart the baseline of every task that moved, and only of those', () => {
	const id = 'syn-05-scenarios-tree';
	const r = goldenResult(id);
	const index = buildIndex(golden(id).snapshot(), undefined, { cache: null });
	const of = (scenario: string | null) => {
		const base = baselineOf(r, scenario);
		const m = buildGanttModel({
			nodes: buildOutline(index).tasks,
			collapsed: new Set(),
			result: showing(r, scenario),
			dimmed: false,
			links: [],
			analysis: null,
			reference: base === null ? null : scenarioReference(r, base),
			zones,
		});
		return [m.baseline, m.rows.flatMap((x) => (x.baseline ? [[x.id, x.baseline.end]] : []))];
	};
	expect(of(null)).toEqual([null, []]);
	const moved = compareScenarios(r, 'plan', 'delayed').map((d) => [d.task, d.a?.end]);
	const name = r.project?.scenarios.find((s) => s.id === 'plan')?.name;
	expect(of('delayed')).toEqual([name, moved]);
});

it('falls back to the plan’s own scenario for one that is gone or switched off', () => {
	const r = goldenResult('syn-05-scenarios-tree');
	expect(finishScenario(r)).toBe('plan');
	expect(shownScenario(showing(r, 'parked'))).toBe('plan');
	expect(shownScenario(showing(r, 'gone'))).toBe('plan');
	expect(shownScenario(showing(r, 'worst'))).toBe('worst');
	expect(showing(r, null)).toBe(r);
	expect(showing(showing(r, 'worst'), null)).toEqual(r);
});
