// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What can be said of a schedule before TaskJuggler makes it: when a task is done at the soonest, and
 * whether it surely fits before a date. Both err on one side, so that what is built on them holds:
 *
 * - `soonest` leaves out that people may be busy, and TaskJuggler does the part of a day a person gives to
 *   a task first thing on it.
 * - `fits` takes all else they have in the plan as done in that very time.
 */
import type { WorkCalendar } from './calendar';
import { DAY, dayOf } from './fields';
import type { Crew, Item } from './model';
import { partOf, rateOf } from './size';
import type { Wall } from './types';

/** When a crew has done `minutes` of work from `from` on; null when out of sight. */
function done(
	crew: readonly Crew[],
	rate: (c: Crew) => number,
	from: Wall,
	minutes: number,
): Wall | null {
	const by = (t: Wall): number =>
		crew.reduce((sum, c) => sum + rate(c) * c.person.calendar.between(from, t), 0);
	// Whole minutes, or halving them would not end.
	let [lo, hi] = [Math.floor(from), Math.floor(from) + DAY];
	for (let step = DAY; by(hi) < minutes - 0.01; step *= 2) {
		if (step > 40 * 365 * DAY) return null;
		[lo, hi] = [hi, hi + step];
	}
	while (hi - lo > 1) {
		const mid = Math.floor((lo + hi) / 2);
		if (by(mid) >= minutes - 0.01) hi = mid;
		else lo = mid;
	}
	return hi;
}

export function soonest(item: Item, from: Wall, usual: WorkCalendar): Wall | null {
	const { size, crew } = item;
	if (size.kind === 'milestone' || size.kind === 'group') return from;
	if (size.kind === 'duration') return from + size.minutes;
	if (size.kind === 'length') return usual.after(from, size.minutes);
	if (crew.every((c) => partOf(c) === 1)) return done(crew, rateOf, from, size.minutes);
	const start = dayOf(from) * DAY;
	const end = done(crew, rateOf, start, size.minutes);
	if (end === null) return null;
	// The work of the last day comes first on it.
	const last = dayOf(end - 1) * DAY;
	const before = crew.reduce(
		(sum, c) => sum + rateOf(c) * c.person.calendar.between(start, last),
		0,
	);
	const full = (c: Crew): number => c.person.efficiency;
	return Math.max(from, done(crew, full, last, Math.max(0, size.minutes - before)) ?? from);
}

/** Whether an item planned back from `until` surely starts at or after `from`. */
export function fits(item: Item, from: Wall, until: Wall, usual: WorkCalendar): boolean {
	const { size, crew } = item;
	if (until < from) return false;
	if (size.kind === 'milestone') return true;
	if (size.kind === 'duration') return until - from >= size.minutes;
	if (size.kind === 'length') return usual.between(from, until) >= size.minutes;
	if (size.kind === 'group') return false;
	const all = crew.reduce((sum, c) => sum + rateOf(c), 0);
	const room = crew.reduce((sum, c) => {
		const own = (size.minutes / all) * partOf(c);
		const free = c.person.calendar.between(from, until) * partOf(c) - (c.person.load - own);
		return sum + Math.max(0, free) * c.person.efficiency;
	}, 0);
	// Some to spare for limits, which are rounded to the plan's finest time.
	return room * 0.9 >= size.minutes;
}
