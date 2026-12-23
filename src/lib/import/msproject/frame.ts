// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The plan's frame: `project … 2026-03-02 +2y`. TaskJuggler refuses a plan in which a task runs past it, so
 * it is half as long again as a simple schedule of the same tasks takes, and longer than the file's own
 * finish. Of random plans, none took a fifth longer than that schedule. Much longer frames make each schedule
 * slower.
 */
import type { WorkCalendar } from './calendar';
import { DAY } from './fields';
import { soonest } from './estimate';
import { order } from './links';
import { isBack, isGroup, type Item, type Person } from './model';
import { partOf, rateOf } from './size';
import type { Wall } from './types';

export const MAX_YEARS = 60;
const ROOM = 90 * DAY;

/** When the last task is done, with people who do one thing after another. Null when that is never. */
export function lastEnd(items: readonly Item[], first: Wall, usual: WorkCalendar): Wall | null {
	const all = items.flatMap((i) => [...i.before, i]);
	const at = new Map(all.map((item, n) => [item, n]));
	const when = new Float64Array(all.length * 2).fill(first);
	const of = (item: Item, end: boolean): Wall =>
		when[2 * (at.get(item) ?? 0) + (end ? 1 : 0)] ?? first;
	const busy = new Map<Person, Wall>();
	let last = first;
	for (const node of order(all).sorted) {
		const item = all[node >> 1] as Item;
		if (node % 2 === 0) {
			let start = Math.max(item.parent ? of(item.parent, false) : first, item.start ?? first);
			for (const l of item.links) {
				if (l.back) continue;
				const from = of(l.from, l.type === 'fs' || isGroup(l.from));
				const end = l.elapsed ? from + l.gap : usual.after(from, l.gap);
				if (end === null) return null;
				start = Math.max(start, end);
			}
			when[node] = start;
			continue;
		}
		let end = isBack(item)
			? (item.end ?? first)
			: (soonest(item, of(item, false), usual) ?? Infinity);
		if (isGroup(item)) for (const k of item.kids) end = Math.max(end, of(k, true));
		const rate = item.crew.reduce((sum, c) => sum + rateOf(c), 0);
		for (const c of item.crew) {
			if (!('minutes' in item.size)) continue;
			const load = item.size.kind === 'effort' ? (item.size.minutes / rate) * partOf(c) : 0;
			const done = c.person.calendar.after(
				Math.max(busy.get(c.person) ?? first, of(item, false)),
				load / (c.person.limit === null ? 1 : c.person.limit / c.person.perDay),
			);
			if (done === null) return null;
			busy.set(
				c.person,
				Math.max(done, busy.get(c.person) ?? first, item.size.kind === 'effort' ? 0 : end),
			);
			end = Math.max(end, done);
		}
		if (!Number.isFinite(end)) return null;
		when[node] = end;
		last = Math.max(last, end, item.end ?? first);
	}
	return last;
}

/** Whole years from `first` that hold `last` with room to spare, and each of `dates`. */
export function yearsFor(first: Wall, last: Wall, dates: readonly Wall[]): number {
	const need =
		Math.max(
			first + (last - first) * 1.5,
			dates.reduce((a, b) => Math.max(a, b), first),
		) + ROOM;
	return Math.max(1, Math.ceil((need - first) / (365 * DAY)));
}
