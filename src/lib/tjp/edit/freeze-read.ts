// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The schedule on screen as a freeze reads it (freeze-plan.ts): each task's booked time, what of it is before
 * the date, and what is recorded by hand: the engine's `recorded` work without what the bookings file says.
 */
import type { TaskScenarioResult } from '../../../engine/protocol';
import type { AttrSite, TaskSymbol } from '../index';
import { bookingScenario, statusDate, unreadTracking } from './bookings-checks';
import { scenarioChain } from './bookings-direction';
import { topScenario } from './dep-graph';
import { keptFile, untilOf } from './freeze';
import { bookingsPath } from './freeze-file';
import type { FreezeAsk } from './freeze-types';
import { isRefused, refused, type Refused, type TaskId, type WorkspacePath } from './types';

export type Span = readonly [from: number, to: number];

/** `a` without `b`; both ascending and disjoint. */
export function without(a: readonly Span[], b: readonly Span[]): Span[] {
	let out = [...a];
	for (const [x, y] of b)
		out = out.flatMap(([from, to]): Span[] =>
			y <= from || x >= to
				? [[from, to]]
				: [[from, Math.min(to, x)] as Span, [Math.max(from, y), to] as Span].filter(
						([p, q]) => p < q,
					),
		);
	return out;
}

/** The part of `spans` inside `by`. */
export const within = (spans: readonly Span[], by: readonly Span[]): Span[] =>
	without(spans, without(spans, by));

export const keyOf = (task: string, person: string): string => `${task} ${person}`;

/** One task and what a freeze has to know of it. */
export interface Row {
	readonly sym: TaskSymbol;
	readonly r: TaskScenarioResult;
	/** The attributes that count in the scenario, own ones, without what the bookings file says. */
	readonly own: readonly AttrSite[];
	/** Every stretch booked, and those before the date; also by hand. */
	readonly all: readonly { readonly person: string; readonly at: Span }[];
	readonly past: readonly { readonly person: string; readonly at: Span }[];
}

export interface Reading {
	readonly scenario: string;
	readonly until: number;
	/** Epoch seconds of the project's start: the result counts minutes from it. */
	readonly base: number;
	readonly slot: number;
	readonly rows: ReadonlyMap<TaskId, Row>;
	/** Work written by hand, by task and person. */
	readonly hand: ReadonlyMap<string, readonly Span[]>;
	readonly efficiency: (person: string) => number;
}

/** Tasks without subtasks that have a result in the scenario, with their work. */
function readResult(ask: FreezeAsk, scenario: string, until: number): Reading | null {
	const { index, result } = ask;
	const { project } = result;
	if (!result.ok || !project?.scenarios.some((s) => s.id === scenario && s.active)) return null;
	const base = Date.parse(project.start) / 1000;
	const chain = scenarioChain(index, scenario);
	const groups = new Set(result.tasks.map((t) => t.parent));
	const booked = new Map<TaskId, { person: string; at: Span }[]>();
	for (const b of result.bookings) {
		if (b.scenario !== scenario) continue;
		const list = booked.get(b.task) ?? [];
		for (const [s, e] of b.intervals)
			list.push({ person: b.resource, at: [base + s * 60, base + e * 60] });
		booked.set(b.task, list);
	}
	const kept = keptFile(ask, null);
	const frozen = new Map<string, Span[]>();
	for (const w of isRefused(kept) ? [] : kept.has.work)
		for (const it of w.items) {
			const k = keyOf(it.task, w.resource);
			frozen.set(k, [...(frozen.get(k) ?? []), [it.start, it.end]]);
		}
	const rows = new Map<TaskId, Row>();
	const hand = new Map<string, Span[]>();
	for (const t of result.tasks) {
		const r = t.scenarios[scenario];
		const sym = index.tasks.get(t.id);
		if (!r || !sym || groups.has(t.id)) continue;
		for (const w of r.recorded) {
			const k = keyOf(t.id, w.resource);
			const spans = w.intervals.map(([s, e]): Span => [base + s * 60, base + e * 60]);
			const mine = without(spans, frozen.get(k) ?? []);
			if (mine.length > 0) hand.set(k, mine);
		}
		const all = booked.get(t.id) ?? [];
		const past = all
			.filter((b) => b.at[0] < until)
			.map((b) => ({ ...b, at: [b.at[0], Math.min(b.at[1], until)] as Span }));
		const own = sym.attrs.filter(
			(a) =>
				(a.scenario === null || chain.includes(a.scenario)) &&
				a.statement.file !== bookingsPath(ask.ws.entry),
		);
		rows.set(t.id, { sym, r, own, all, past });
	}
	const by = new Map(result.resources.map((r) => [r.id, r.scenarios[scenario]?.efficiency ?? 1]));
	return {
		scenario,
		until,
		base,
		slot: project.timingResolutionMin * 60,
		rows,
		hand,
		efficiency: (person) => by.get(person) ?? 1,
	};
}

/** The size that counts: the last of the ones the task has. */
export const sizeOf = (row: Row): AttrSite | undefined =>
	row.own.filter((a) => ['effort', 'length', 'duration'].includes(a.keyword)).pop();

export const slotsOf = (read: Reading, [from, to]: Span): number =>
	Math.round((to - from) / read.slot);

/** Slots of effort in `work`. */
export const effortOf = (read: Reading, work: Row['all']): number =>
	work.reduce((n, w) => n + slotsOf(read, w.at) * read.efficiency(w.person), 0);

export interface Ready {
	readonly read: Reading;
	readonly path: WorkspacePath;
	readonly addFile: boolean;
}

/** What `planFreeze` and `withWorkLeft` both need, or the refusal. */
export function ready(ask: FreezeAsk): Ready | Refused {
	const { ws, index } = ask;
	const ctx = { ws, index, opts: {} };
	const unread = unreadTracking(ctx);
	if (unread) return refused('text-only', [unread]);
	const top = topScenario(index);
	const scenario = bookingScenario(ws, index) ?? top;
	const kept = keptFile(ask, scenario === top ? '' : scenario);
	if (isRefused(kept)) return kept;
	const until = untilOf(ask, ask.day);
	if (isRefused(until)) return until;
	const now = statusDate(index);
	if (now !== null && until < now)
		return refused(
			'freeze-early',
			(index.project?.attrs ?? []).filter((a) => a.keyword === 'now').map((a) => a.statement),
			{ affects: [] },
		);
	const read = readResult(ask, scenario, until);
	if (!read) return refused('needs-schedule');
	return { read, path: bookingsPath(ws.entry), addFile: kept.file === null };
}
