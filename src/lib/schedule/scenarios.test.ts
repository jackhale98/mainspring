// SPDX-License-Identifier: GPL-2.0-or-later
// What is compared with what, and the list of moved tasks (scenarios.ts, phase-5.md 13) on every golden
// plan with more than one scheduled scenario.
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { loadCorpus } from '../../../tests/golden/corpus';
import { goldenResult } from '../gantt/intents-testing';
import { snapshotOf } from '../baselines/snapshot';
import { compareScenarios, compareWith, referenceFinish } from './compare';
import { activeScenarios, baselineOf, baselineReference } from './scenarios';

describe('the baseline', () => {
	it('is the nearest scheduled scenario above the shown one', () => {
		const r = goldenResult('syn-05-scenarios-tree');
		expect(activeScenarios(r).map((s) => s.id)).toEqual(['plan', 'delayed', 'worst']);
		expect(['plan', 'delayed', 'worst', 'gone', null].map((s) => baselineOf(r, s))).toEqual([
			null,
			'plan',
			'delayed',
			null,
			null,
		]);
		const off = {
			...r,
			project: {
				...r.project!,
				scenarios: r.project!.scenarios.map((s) =>
					s.id === 'delayed' ? { ...s, active: false } : s,
				),
			},
		};
		expect(baselineOf(off, 'worst')).toBe('plan');
		expect(baselineOf(null, 'plan')).toBeNull();
	});
});

describe('the compare list', () => {
	const plans = loadCorpus().filter(
		({ golden: g }) => activeScenarios(g.result as ScheduleResult).length > 1,
	);
	it('has plans to look at', () => expect(plans.length).toBeGreaterThan(2));

	it.each(plans.map((p) => [p.golden.id, p.golden.result as ScheduleResult] as const))(
		'%s: every task whose dates differ, and no other',
		(_id, r) => {
			const ids = activeScenarios(r).map((s) => s.id);
			for (const a of ids) {
				for (const b of ids) {
					const list = compareScenarios(r, a, b);
					const listed = new Set(list.map((d) => d.task));
					for (const t of r.tasks) {
						const at = (s: string) => `${t.scenarios[s]?.start} ${t.scenarios[s]?.end}`;
						expect(listed.has(t.id)).toBe(at(a) !== at(b));
					}
					// In the plan's order, and the same tasks the other way round.
					expect(list.map((d) => d.task)).toEqual(
						r.tasks.map((t) => t.id).filter((x) => listed.has(x)),
					);
					expect(compareScenarios(r, b, a).map((d) => d.task)).toEqual(list.map((d) => d.task));
				}
			}
		},
	);

	it('says both dates', () => {
		const list = compareScenarios(goldenResult('syn-05-scenarios-tree'), 'plan', 'delayed');
		expect(list.map((d) => [d.task, d.a?.end, d.b?.end])).toEqual([
			['launch', 25500, 34140],
			['launch.build', 16860, 22620],
			['launch.test', 25500, 34140],
			['launch.ship', 25500, 34140],
		]);
	});
});

describe('a baseline', () => {
	const r = goldenResult('syn-05-scenarios-tree');
	const set = (tasks = snapshotOf(r)) => {
		const at = { from: 0, to: 0 };
		return baselineReference(r, { id: 'b1', name: 'B', at: 0, tasks, ...at, nameAt: at });
	};

	it('has the dates it was set with: the same differences as the scenario it was taken from', () => {
		expect(compareWith(r, set(), 'plan')).toEqual([]);
		const same = compareScenarios(r, 'plan', 'delayed');
		expect(same.length).toBeGreaterThan(3);
		expect(compareWith(r, set(), 'delayed').map((d) => [d.task, d.a?.end, d.b])).toEqual(
			same.map((d) => [d.task, d.a?.end, d.b]),
		);
		expect(referenceFinish(set())).toBe(25500);
	});

	it('says what was added and removed since, the removed ones last with their name', () => {
		const [first, ...rest] = snapshotOf(r);
		if (!first) throw new Error('no task');
		const list = compareWith(r, set([{ ...first, id: 'gone', name: 'Gone' }, ...rest]), 'plan');
		expect(list.map((d) => [d.task, d.name, d.a === null, d.b === null])).toEqual([
			[first.id, first.name, true, false],
			['gone', 'Gone', false, true],
		]);
	});
});
