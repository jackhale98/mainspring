// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Costs view writes (ADR-0030): the heads, rows and totals of its tables, from the lines of view.ts
 * and the plan's money. A narrow screen keeps one amount in a column and says the others under the name.
 */
import type { CostsBy } from '../state/costs-view.svelte';
import { costsViewStrings as S } from '../strings-costs-view';
import type { Budget } from './budget';
import type { Money } from './money';
import type { AccountLine, Money5, PersonLine, TaskLine } from './view';

/** A row of the view's table. */
export interface CostsRow {
	readonly id: string;
	readonly name: string;
	/** A second line: what a narrow screen has no column for. */
	readonly sub?: string;
	/** Beside the name: "Added", "Removed". */
	readonly tag?: string;
	/** The amounts, one for each column. */
	readonly cells: readonly string[];
	/** Which of the cells is over its budget. */
	readonly over?: number;
	/** 1-based, in a tree. */
	readonly level?: number;
	readonly expandable?: boolean;
	readonly expanded?: boolean;
	/** Not in the plan: it has no details to open. */
	readonly fixed?: boolean;
}

export interface TableShape {
	readonly narrow: boolean;
	/** The plan has revenue: tasks show it and the balance. */
	readonly revenue: boolean;
	/** A baseline is chosen: tasks show the budget and the variance. */
	readonly budget: boolean;
}

export interface Tile {
	readonly name: string;
	readonly value: string;
	readonly over?: boolean;
}

/** Half a cent: what differs by less is the same amount. */
const SAME = 0.005;

export function columnsOf(
	by: CostsBy,
	shape: TableShape,
	months: readonly string[],
): readonly string[] {
	const V = S.view;
	if (by === 'months') return [...months, V.total];
	if (shape.narrow) return [V.atCompletion];
	const base = [V.actual, V.remaining, V.atCompletion];
	if (by !== 'tasks') return base;
	return [
		...base,
		...(shape.revenue ? [V.revenue, V.balance] : []),
		...(shape.budget ? [V.budget, V.variance] : []),
	];
}

const pair = (name: string, amount: string): string => `${name} ${amount}`;
const together = (a: string, b: string): string => `${a} · ${b}`;

export function taskRows(
	lines: readonly TaskLine[],
	money: Money,
	shape: TableShape,
): readonly CostsRow[] {
	const V = S.view;
	return lines.map((t): CostsRow => {
		const variance = t.variance === null ? '' : money.signed(t.variance);
		const kept = t.budget === null ? '' : money(t.budget);
		const cells = shape.narrow
			? [money(t.total)]
			: [
					money(t.actual),
					money(t.remaining),
					money(t.total),
					...(shape.revenue ? [money(t.revenue), money(t.balance)] : []),
					...(shape.budget ? [kept, variance] : []),
				];
		const actual = pair(V.actual, money(t.actual));
		const sub = !shape.budget
			? together(
					actual,
					t.revenue !== 0
						? pair(V.revenue, money(t.revenue))
						: pair(V.remaining, money(t.remaining)),
				)
			: t.budget === null
				? actual
				: together(pair(V.budget, kept), pair(V.variance, variance));
		const over = shape.budget && !shape.narrow && (t.variance ?? 0) > SAME;
		return {
			id: t.id,
			name: t.name,
			level: t.level,
			expandable: t.expandable,
			expanded: t.expanded,
			fixed: t.since === 'removed',
			...(t.since ? { tag: t.since === 'added' ? V.added : V.removed } : {}),
			...(shape.narrow ? { sub } : {}),
			...(over ? { over: cells.length - 1 } : {}),
			cells,
		};
	});
}

/** The amounts of a person or an account: At completion, with the two it is made of. */
function spent(
	x: { readonly actual: number; readonly remaining: number; readonly total: number },
	money: Money,
	narrow: boolean,
): Pick<CostsRow, 'cells' | 'sub'> {
	if (!narrow) return { cells: [money(x.actual), money(x.remaining), money(x.total)] };
	return {
		cells: [money(x.total)],
		sub: together(pair(S.view.actual, money(x.actual)), pair(S.view.remaining, money(x.remaining))),
	};
}

export function personRows(
	lines: readonly PersonLine[],
	money: Money,
	narrow: boolean,
): readonly CostsRow[] {
	return lines.map((p) => ({ id: p.id, name: p.name, ...spent(p, money, narrow) }));
}

/** By account: what it comes to, or (`months`) a column a month and the total. */
export function accountRows(
	lines: readonly AccountLine[],
	money: Money,
	by: 'accounts' | 'months',
	narrow: boolean,
): readonly CostsRow[] {
	return lines.map((a) => ({
		id: a.id,
		name: a.name,
		level: a.level,
		expandable: a.expandable,
		expanded: a.expanded,
		...(by === 'months'
			? { cells: [...a.byMonth.map((n) => money(n)), money(a.total)] }
			: spent(a, money, narrow)),
	}));
}

/** The totals above the table; revenue and the balance only for a plan with revenue, as the tasks' table. */
export function tilesOf(
	totals: Money5,
	budget: Budget['total'] | null,
	money: Money,
): readonly Tile[] {
	const V = S.view;
	return [
		{ name: V.actual, value: money(totals.actual) },
		{ name: V.remaining, value: money(totals.remaining) },
		{ name: V.atCompletion, value: money(totals.total) },
		...(budget
			? [
					{ name: V.budget, value: money(budget.budget) },
					{ name: V.variance, value: money.signed(budget.variance), over: budget.variance > SAME },
				]
			: []),
		...(totals.revenue !== 0
			? [
					{ name: V.revenue, value: money(totals.revenue) },
					{ name: V.balance, value: money(totals.balance), over: totals.balance < -SAME },
				]
			: []),
	];
}
