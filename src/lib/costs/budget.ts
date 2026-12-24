// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Budget and Variance of the Costs view (ADR-0030 #8): the cost at completion of each task now, against the
 * one a baseline kept. Variance is now less the budget, so above zero is over it. Amounts
 * given to an account by itself (`credits`) belong to no task, so they are in neither.
 */
import type { ScheduleResult } from '../../engine/protocol';
import type { Baseline, BaselineTask } from '../baselines/file';
import type { TaskId } from '../tjp/index';

export interface BudgetLine {
	/** Of the task and all that is or was in it; null when nothing of it is in the baseline. */
	readonly budget: number | null;
	readonly variance: number;
}
export interface Budget {
	/** By task id, every task of the schedule. */
	readonly tasks: ReadonlyMap<TaskId, BudgetLine>;
	/**
	 * What had a budget and is not in the plan any more, in the baseline's order: of a group that is gone the
	 * group, with what went with it. The groups it was in have it in their budgets too.
	 */
	readonly removed: readonly {
		readonly id: TaskId;
		readonly name: string;
		readonly budget: number;
	}[];
	/** Of all tasks, with those no longer in the plan. */
	readonly total: {
		readonly budget: number;
		readonly atCompletion: number;
		readonly variance: number;
	};
}

/** Whole cents, and never `-0`. */
const cents = (n: number): number => Number(n.toFixed(2)) || 0;

/** A task and the groups it is in, from the inside out. */
const chain = (id: TaskId): readonly TaskId[] => {
	const out = [id];
	for (let i = id.lastIndexOf('.'); i > 0; i = id.lastIndexOf('.', i - 1)) out.push(id.slice(0, i));
	return out;
};

/** Null when the plan's costs are off, or were when the baseline was set. */
export function budgetOf(
	baseline: Pick<Baseline, 'tasks'>,
	r: Pick<ScheduleResult, 'tasks' | 'costs'>,
	scenario: string,
): Budget | null {
	const costs = r.costs?.scenarios[scenario]?.tasks;
	const lines = baseline.tasks.filter(
		(t): t is BaselineTask & { readonly cost: number } => t.cost !== undefined,
	);
	if (!costs || lines.length === 0) return null;
	const now = (id: TaskId): number => costs[id]?.cost.total ?? 0;
	const here = new Set(r.tasks.map((t) => t.id));
	const gone = new Set(lines.flatMap((t) => (here.has(t.id) ? [] : [t.id])));
	/** Each line counts for its task and the groups it is in now: the ids follow a task that moves. */
	const budgets = new Map<TaskId, number>();
	const removed = new Map<TaskId, number>();
	let whole = 0;
	for (const { id, cost } of lines) {
		whole += cost;
		const ids = chain(id);
		for (const up of ids) budgets.set(up, (budgets.get(up) ?? 0) + cost);
		const top = ids.filter((up) => gone.has(up)).at(-1);
		if (top !== undefined) removed.set(top, (removed.get(top) ?? 0) + cost);
	}
	const budget = cents(whole);
	const top = r.tasks.filter((t) => !t.id.includes('.'));
	const atCompletion = cents(top.reduce((n, t) => n + now(t.id), 0));
	return {
		tasks: new Map(
			r.tasks.map(({ id }) => {
				const b = budgets.get(id);
				const line = b === undefined ? null : cents(b);
				return [id, { budget: line, variance: cents(cents(now(id)) - (line ?? 0)) }];
			}),
		),
		removed: lines.flatMap(({ id, name }) => {
			const b = cents(removed.get(id) ?? 0);
			return b === 0 ? [] : [{ id, name, budget: b }];
		}),
		total: { budget, atCompletion, variance: cents(atCompletion - budget) },
	};
}
