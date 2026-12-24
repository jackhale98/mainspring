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
	/** Null for a task added since the baseline. */
	readonly budget: number | null;
	readonly variance: number;
}
export interface Budget {
	/** By task id, every task of the schedule. */
	readonly tasks: ReadonlyMap<TaskId, BudgetLine>;
	/** Those with a budget that are not in the plan any more, in the baseline's order: of a group and its subtasks the group. */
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

/** Whole cents, as a baseline keeps them, and never `-0`. */
const cents = (n: number): number => Number(n.toFixed(2)) || 0;

const parentOf = (id: TaskId): TaskId => id.slice(0, Math.max(0, id.lastIndexOf('.')));
/** The tasks no other of `ids` holds: their amounts add up to the whole. */
const topOf = <T extends { readonly id: TaskId }>(list: readonly T[]): readonly T[] => {
	const ids = new Set(list.map((t) => t.id));
	const inside = (id: TaskId): boolean => {
		for (let up = parentOf(id); up !== ''; up = parentOf(up)) if (ids.has(up)) return true;
		return false;
	};
	return list.filter((t) => !inside(t.id));
};
const sum = (list: readonly number[]): number => cents(list.reduce((a, b) => a + b, 0));

/** Null when the plan's costs are off, or were when the baseline was set. */
export function budgetOf(
	baseline: Pick<Baseline, 'tasks'>,
	r: Pick<ScheduleResult, 'tasks' | 'costs'>,
	scenario: string,
): Budget | null {
	const costs = r.costs?.scenarios[scenario]?.tasks;
	const kept = baseline.tasks.filter(
		(t): t is BaselineTask & { readonly cost: number } => t.cost !== undefined,
	);
	if (!costs || kept.length === 0) return null;
	const now = (id: TaskId): number => cents(costs[id]?.cost.total ?? 0);
	const was = new Map(kept.map((t) => [t.id, t.cost]));
	const ids = new Set(r.tasks.map((t) => t.id));
	const budget = sum(topOf(kept).map((t) => t.cost));
	const atCompletion = sum(topOf(r.tasks).map((t) => costs[t.id]?.cost.total ?? 0));
	return {
		tasks: new Map(
			r.tasks.map((t) => {
				const b = was.get(t.id) ?? null;
				return [t.id, { budget: b, variance: cents(now(t.id) - (b ?? 0)) }];
			}),
		),
		removed: topOf(kept.filter((t) => !ids.has(t.id) && t.cost !== 0)).map((t) => ({
			id: t.id,
			name: t.name,
			budget: t.cost,
		})),
		total: { budget, atCompletion, variance: cents(atCompletion - budget) },
	};
}
