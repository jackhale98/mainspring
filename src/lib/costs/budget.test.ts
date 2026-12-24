// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { parseBaselines, printBaseline } from '../baselines/file';
import { movedIds } from '../baselines/path';
import { snapshotOf } from '../baselines/snapshot';
import { goldenResult } from '../schedule/explain-testing';
import { shownScenario } from '../schedule/finish';
import { budgetOf } from './budget';

const GOLDEN = goldenResult('syn-31-costs-accounts');
const scenario = shownScenario(GOLDEN) ?? '';
/** The baseline of a schedule, as the file gives it back. */
const saved = (r: ScheduleResult) => {
	const [b] = parseBaselines(
		printBaseline({ id: 'b1', name: 'B', at: 0, tasks: snapshotOf(r) }).join('\n'),
	);
	if (!b) throw new Error('no baseline');
	return b;
};
/** A schedule of tasks with these costs at completion. */
const plan = (costs: Record<string, number>): ScheduleResult => {
	const [task] = GOLDEN.tasks;
	if (!task || !GOLDEN.costs) throw new Error('no task');
	const tasks = Object.fromEntries(
		Object.entries(costs).map(([id, total]) => [
			id,
			{ cost: { total, toDate: 0 }, revenue: { total: 0, toDate: 0 } },
		]),
	);
	return {
		...GOLDEN,
		tasks: Object.keys(costs).map((id) => ({ ...task, id, name: id })),
		costs: {
			...GOLDEN.costs,
			scenarios: { [scenario]: { tasks, people: {}, accounts: {}, withoutAccount: [] } },
		},
	};
};

describe('the budget of a baseline', () => {
	it('is each task’s cost at completion, to the cent, so nothing varies at first', () => {
		const b = budgetOf(saved(GOLDEN), GOLDEN, scenario);
		const costs = GOLDEN.costs?.scenarios[scenario];
		expect(b?.total.budget).toBeGreaterThan(0);
		const top = GOLDEN.tasks.filter((t) => !t.id.includes('.'));
		expect(b?.total.budget).toBeCloseTo(
			top.reduce((n, t) => n + (costs?.tasks[t.id]?.cost.total ?? 0), 0),
			1,
		);
		expect(b?.total.variance).toBe(0);
		expect(b?.removed).toEqual([]);
		expect([...(b?.tasks.keys() ?? [])]).toEqual(GOLDEN.tasks.map((t) => t.id));
		for (const [id, line] of b?.tasks ?? []) {
			expect(line.budget).toBeCloseTo(costs?.tasks[id]?.cost.total ?? 0, 2);
			expect(line.variance).toBe(0);
		}
	});

	it('is over or under it, and a third of a cent is neither', () => {
		const was = saved(plan({ g: 300, 'g.a': 100, 'g.b': 200, c: 1000 / 3 }));
		const b = budgetOf(was, plan({ g: 350.5, 'g.a': 150.5, 'g.b': 200, c: 1000 / 3 }), scenario);
		expect(Object.fromEntries(b?.tasks ?? [])).toEqual({
			g: { budget: 300, variance: 50.5 },
			'g.a': { budget: 100, variance: 50.5 },
			'g.b': { budget: 200, variance: 0 },
			c: { budget: 333.33, variance: 0 },
		});
		expect(b?.total).toEqual({ budget: 633.33, atCompletion: 683.83, variance: 50.5 });
	});

	it('counts tasks added since and those taken out, a group once', () => {
		const was = saved(plan({ g: 300, 'g.a': 100, 'g.b': 200, c: 5, 'c.x': 5, m: 0 }));
		const b = budgetOf(was, plan({ c: 5, 'c.x': 5, n: 40 }), scenario);
		expect(b?.tasks.get('n')).toEqual({ budget: null, variance: 40 });
		expect(b?.removed).toEqual([{ id: 'g', name: 'g', budget: 300 }]);
		expect(b?.total).toEqual({ budget: 305, atCompletion: 45, variance: -260 });
	});

	it.each([
		['to the top level', 'a.x', 'x'],
		['into a group newer than the baseline', 'a.x', 'n.x'],
		['into an older group', 'b', 'a.b'],
		['with all that is in it', 'a', 'g.a'],
	])('stays the whole when a task moves %s', (_where, from, to) => {
		const move = (id: string): string =>
			id === from || id.startsWith(`${from}.`) ? to + id.slice(from.length) : id;
		/** What each task costs by itself, and so with all that is in it. */
		const own = { a: 1000, 'a.x': 400, 'a.y': 800, b: 50, g: 0, 'g.h': 0 };
		const totals = (at: Record<string, number>): Record<string, number> =>
			Object.fromEntries(
				Object.keys(at).map((id) => [
					id,
					Object.entries(at).reduce((n, [k, c]) => (`${k}.`.startsWith(`${id}.`) ? n + c : n), 0),
				]),
			);
		const was = saved(plan(totals(own)));
		const file = printBaseline(was).join('\n');
		const moved = movedIds(file, move).reduceRight(
			(t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to),
			file,
		);
		const then = parseBaselines(moved)[0] ?? was;
		const now = Object.fromEntries(Object.entries(own).map(([id, c]) => [move(id), c]));
		const b = budgetOf(then, plan(totals(to === 'n.x' ? { ...now, n: 0 } : now)), scenario);
		expect(b?.total).toEqual({ budget: 2250, atCompletion: 2250, variance: 0 });
		expect([...(b?.tasks.values() ?? [])].every((l) => l.variance === 0)).toBe(true);
		expect(b?.removed).toEqual([]);
	});

	it('keeps what was taken out in the budget of the group it was in', () => {
		const was = saved(plan({ g: 310, 'g.a': 100, 'g.b': 200 }));
		const b = budgetOf(was, plan({ g: 110, 'g.a': 100 }), scenario);
		expect(b?.tasks.get('g')).toEqual({ budget: 310, variance: -200 });
		expect(b?.removed).toEqual([{ id: 'g.b', name: 'g.b', budget: 200 }]);
		expect(b?.total.variance).toBe(-200);
	});

	it('is none without costs then or now, or in a scenario without any', () => {
		const { costs: _off, ...off } = GOLDEN;
		expect(snapshotOf(off).every((t) => !('cost' in t))).toBe(true);
		expect(budgetOf(saved(off), GOLDEN, scenario)).toBeNull();
		expect(budgetOf(saved(GOLDEN), off, scenario)).toBeNull();
		expect(budgetOf(saved(GOLDEN), GOLDEN, 'nobody')).toBeNull();
	});
});
