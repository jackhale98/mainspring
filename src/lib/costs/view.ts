// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Costs view lists (ADR-0030), made from the engine's amounts: the app adds nothing up (budget.ts is
 * the exception that exists). Remaining is At completion less Actual, and Balance is Revenue less At
 * completion: two figures the engine gives, side by side. Tasks and accounts are in the plan's order.
 */
import type { Amount, CostsResult, Minutes, ScheduleResult } from '../../engine/protocol';
import type { Budget } from './budget';

export interface Figures {
	readonly actual: number;
	readonly remaining: number;
	readonly total: number;
}
export interface Money5 extends Figures {
	readonly revenue: number;
	readonly balance: number;
}

/** A line of a tree. */
export interface Line {
	readonly id: string;
	readonly name: string;
	/** 1-based. */
	readonly level: number;
	readonly expandable: boolean;
	readonly expanded: boolean;
}

export interface TaskLine extends Line, Money5 {
	/** Null without a budget, and for a task added since the baseline. */
	readonly budget: number | null;
	readonly variance: number | null;
	readonly since: 'added' | 'removed' | null;
}
export interface AccountLine extends Line, Figures {
	readonly byMonth: readonly number[];
}
export interface PersonLine extends Figures {
	readonly id: string;
	readonly name: string;
}

export type Priced = Pick<ScheduleResult, 'tasks' | 'resources' | 'costs'>;

const figures = (a: Amount | undefined): Figures => {
	const total = a?.total ?? 0;
	const actual = a?.toDate ?? 0;
	return { actual, total, remaining: total - actual };
};

const money5 = (cost: Amount | undefined, revenue: number): Money5 => {
	const f = figures(cost);
	return { ...f, revenue, balance: revenue - f.total };
};

/** The key a collapsed task has in the app, as in the outline and the Gantt. */
export const collapseKey = (id: string): string => `task:${id}`;

/** The plan's totals: those of the two accounts of `balance`. Null when the scenario has no amounts. */
export function totalsOf(costs: CostsResult, scenario: string): Money5 | null {
	const s = costs.scenarios[scenario];
	if (!s) return null;
	return money5(s.accounts[costs.costAccount], s.accounts[costs.revenueAccount]?.total ?? 0);
}

export function taskLines(
	r: Priced,
	scenario: string,
	collapsed: ReadonlySet<string>,
	budget: Budget | null,
): readonly TaskLine[] {
	const s = r.costs?.scenarios[scenario];
	if (!s) return [];
	const parents = new Set(r.tasks.map((t) => t.parent));
	/** By id: the level, and whether what is in it shows. */
	const seen = new Map<string, { level: number; open: boolean }>();
	const out: TaskLine[] = [];
	for (const t of r.tasks) {
		const up = t.parent === null ? null : seen.get(t.parent);
		const level = (up?.level ?? 0) + 1;
		const shown = up?.open ?? true;
		const expandable = parents.has(t.id);
		const expanded = expandable && !collapsed.has(collapseKey(t.id));
		seen.set(t.id, { level, open: shown && (!expandable || expanded) });
		if (!shown) continue;
		const amounts = s.tasks[t.id];
		const line = budget?.tasks.get(t.id);
		out.push({
			id: t.id,
			name: t.name,
			level,
			expandable,
			expanded,
			...money5(amounts?.cost, amounts?.revenue.total ?? 0),
			budget: line?.budget ?? null,
			variance: line && line.budget !== null ? line.variance : null,
			since: budget && line?.budget === null ? 'added' : null,
		});
	}
	for (const t of budget?.removed ?? []) {
		out.push({
			id: t.id,
			name: t.name,
			level: 1,
			expandable: false,
			expanded: false,
			...money5(undefined, 0),
			budget: t.budget,
			variance: -t.budget,
			since: 'removed',
		});
	}
	return out;
}

/** The accounts of `balance` and all below them, those that count revenue among them. */
export function accountLines(
	costs: CostsResult,
	scenario: string,
	closed: ReadonlySet<string>,
): readonly AccountLine[] {
	const s = costs.scenarios[scenario];
	if (!s) return [];
	const parents = new Set(costs.accounts.map((a) => a.parent));
	const seen = new Map<string, { level: number; open: boolean }>();
	const out: AccountLine[] = [];
	for (const a of costs.accounts) {
		const up = a.parent === null ? null : seen.get(a.parent);
		const level = (up?.level ?? 0) + 1;
		const shown = up?.open ?? true;
		const expandable = parents.has(a.id);
		const expanded = expandable && !closed.has(a.id);
		seen.set(a.id, { level, open: shown && (!expandable || expanded) });
		if (!shown) continue;
		const amount = s.accounts[a.id];
		out.push({
			id: a.id,
			name: a.name,
			level,
			expandable,
			expanded,
			...figures(amount),
			byMonth: amount?.byMonth ?? costs.months.map(() => 0),
		});
	}
	return out;
}

/** Everybody with a cost, in the plan's order. */
export function personLines(r: Priced, scenario: string): readonly PersonLine[] {
	const people = r.costs?.scenarios[scenario]?.people ?? {};
	return r.resources.flatMap((p) => {
		const amount = people[p.id];
		return amount ? [{ id: p.id, name: p.name, ...figures(amount) }] : [];
	});
}

/** "Jan 2026" for each month of the result, in the plan's zone. */
export function monthNames(
	months: readonly Minutes[],
	start: string,
	zone: string | null,
	locale?: string,
): readonly string[] {
	const format = new Intl.DateTimeFormat(locale, {
		month: 'short',
		year: 'numeric',
		timeZone: zone ?? 'UTC',
	});
	const zero = Date.parse(start);
	return months.map((m) => format.format(zero + m * 60_000));
}

export interface RowWindow {
	readonly start: number;
	/** One past the last row mounted. */
	readonly end: number;
	/** The heights of what is left out above and below, in px. */
	readonly before: number;
	readonly after: number;
}

/** A table up to this long is mounted whole. */
export const WINDOW_ABOVE = 100;
const OVERSCAN = 12;

/** The rows of a long table to mount for a scroll position (a plan of thousands of tasks scrolls smoothly). */
export function windowOf(
	total: number,
	scrolled: number,
	viewport: number,
	rowHeight: number,
): RowWindow {
	if (total <= WINDOW_ABOVE || rowHeight <= 0 || viewport <= 0) {
		return { start: 0, end: total, before: 0, after: 0 };
	}
	const top = Math.max(0, scrolled);
	const start = Math.max(0, Math.min(total, Math.floor(top / rowHeight) - OVERSCAN));
	const end = Math.max(start, Math.min(total, Math.ceil((top + viewport) / rowHeight) + OVERSCAN));
	return { start, end, before: start * rowHeight, after: (total - end) * rowHeight };
}
