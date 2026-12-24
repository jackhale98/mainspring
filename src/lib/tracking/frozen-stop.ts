// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Whether a record of work on frozen days would stop the plan (frozen-days.ts). In a frozen plan the tasks
 * are held where they were by their recorded work, so there is no room to give way: TaskJuggler refuses a
 * task that begins before the ones it waits for are over. This looks at the recorded work as it would be
 * and says which two tasks are in each other's way. It knows no gaps between tasks and nothing of what the
 * scheduler does after the status date; what it misses, the message of the frozen plan has a way out for.
 */
import type { SymbolIndex } from '../tjp/index';
import { datesOf, inScenario, statusDate } from '../tjp/edit/bookings-checks';
import { bookingsPath } from '../tjp/edit/freeze-file';
import { laterThan, soonerThan } from '../tjp/edit/freeze-out';
import type { TaskId } from '../tjp/edit/types';
import type { WorkspaceSnapshot } from '../workspace/workspace';

/** Epoch seconds. */
export type Stretch = readonly [start: number, end: number];

export interface Recorded {
	readonly task: TaskId;
	readonly resource: string;
	/** The scenario's id. */
	readonly scenario: string;
	/** The whole days on which what was frozen for the person goes. */
	readonly days: readonly Stretch[];
	/** The hours that are recorded: within the person's working time. */
	readonly hours: readonly Stretch[];
}

export interface Stop {
	/**
	 * - `ends`: `task` would be over only after the others have begun.
	 * - `leaves`: `task` would have work left after the status date, and the others have begun.
	 * - `starts`: `task` would begin only after the others, which wait for that, have begun.
	 * - `early`: `task` would begin before the others are over; `before`: before they have begun.
	 */
	readonly why: 'ends' | 'leaves' | 'starts' | 'early' | 'before';
	readonly task: TaskId;
	readonly others: readonly TaskId[];
}

/** Where a task begins and ends in the schedule on screen, in epoch seconds. */
export type Shown = (
	task: TaskId,
) => { readonly start: number | null; readonly end: number | null } | null;

const minus = (from: Stretch, days: readonly Stretch[]): Stretch[] =>
	days.reduce<Stretch[]>(
		(left, [a, b]) =>
			left.flatMap(([s, e]): Stretch[] =>
				b <= s || e <= a
					? [[s, e]]
					: [...(s < a ? [[s, a] as const] : []), ...(b < e ? [[b, e] as const] : [])],
			),
		[from],
	);
export const common = (a: readonly Stretch[], b: readonly Stretch[]): Stretch[] =>
	a.flatMap(([s, e]) =>
		b.flatMap(([x, y]): Stretch[] => (s < y && x < e ? [[Math.max(s, x), Math.min(e, y)]] : [])),
	);
const length = (list: readonly Stretch[]): number => list.reduce((n, [s, e]) => n + e - s, 0);
const begin = (list: readonly Stretch[]): number =>
	list.reduce((m, [s]) => Math.min(m, s), Infinity);
const end = (list: readonly Stretch[]): number =>
	list.reduce((m, [, e]) => Math.max(m, e), -Infinity);

export function stopOf(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	r: Recorded,
	shown: Shown,
): Stop | null {
	const frozen = bookingsPath(ws.entry);
	const was = new Map<TaskId, Stretch[]>();
	const is = new Map<TaskId, Stretch[]>();
	const put = (to: Map<TaskId, Stretch[]>, task: TaskId, list: readonly Stretch[]): void => {
		to.set(task, [...(to.get(task) ?? []), ...list]);
	};
	for (const b of index.bookings) {
		if (b.task === null || b.textOnly || !inScenario(index, b, r.scenario)) continue;
		const all = (b.intervals ?? []).map((i): Stretch => [i.start, i.end]);
		const goes = b.resource === r.resource && b.statement.file === frozen;
		put(was, b.task, all);
		put(is, b.task, goes ? all.flatMap((i) => minus(i, r.days)) : all);
	}
	put(is, r.task, r.hours);
	const before = (t: TaskId): readonly Stretch[] => was.get(t) ?? [];
	const after = (t: TaskId): readonly Stretch[] => is.get(t) ?? [];
	const says = (t: TaskId, ...words: readonly string[]): boolean =>
		index.tasks.get(t)?.attrs.some((a) => words.includes(a.keyword)) ?? false;
	const names = (ids: Iterable<TaskId>, those: (t: TaskId) => boolean): readonly TaskId[] =>
		[...ids].filter(those);

	/** When a task begins: at its recorded work or its own date, which a freeze also writes without work. */
	const begins = (t: TaskId): number => {
		const sym = index.tasks.get(t);
		const start = sym ? datesOf({ ws, index }, sym, r.scenario).start : null;
		return Math.min(begin(after(t)), start ?? Infinity);
	};
	const now = statusDate(index) ?? -Infinity;

	const changed = [...is.keys()].filter(
		(t) => t === r.task || length(after(t)) < length(before(t)),
	);
	for (const task of changed) {
		const [old, left] = [before(task), after(task)];
		const effort = says(task, 'effort');
		const later = laterThan(ws, index, task, true);
		// However it is sized, a task is not over before its last recorded work, unless it says its end.
		const over = says(task, 'end')
			? []
			: names(later, (t) => begins(t) < end(left) && end(old) <= begins(t));
		if (over.length > 0) return { why: 'ends', task, others: over };
		// Of another size than effort, it is planned anew only when nothing is recorded.
		const less = effort ? length(left) < length(old) : left.length === 0;
		const begun = less ? names(later, (t) => begins(t) < now) : [];
		if (begun.length > 0) return { why: 'leaves', task, others: begun };
		// A date of its own holds it: the freeze writes one where it is needed.
		if (says(task, 'start') || begin(left) <= begin(old)) continue;
		const waits = names(laterThan(ws, index, task), (t) => begins(t) < begin(left));
		if (waits.length > 0) return { why: 'starts', task, others: waits };
	}
	const start = begin(after(r.task));
	if (start >= begin(before(r.task)) || (says(r.task, 'start') && !says(r.task, 'effort')))
		return null;
	const sooner = soonerThan(ws, index, r.task);
	const running = names(sooner.over, (t) => (shown(t)?.end ?? -Infinity) > start);
	if (running.length > 0) return { why: 'early', task: r.task, others: running };
	const waiting = names(sooner.begun, (t) => (shown(t)?.start ?? -Infinity) > start);
	return waiting.length > 0 ? { why: 'before', task: r.task, others: waiting } : null;
}
