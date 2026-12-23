// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The exceptions of a calendar as leave: whole days off, and the hours a changed day has less than usual.
 * TaskJuggler has no way to say that a single day has more, so that is a note. The project's leave holds
 * for everyone in the plan; someone who works on such a day in the file is in a note too.
 */
import { minutesOf, without, type WorkCalendar } from './calendar';
import { DAY } from './fields';
import type { Notes } from './notes';
import { clean } from './text';
import { weekdayOf } from './repeats';
import type { MspException, Wall } from './types';

export interface Off {
	readonly name: string;
	readonly from: Wall;
	readonly to: Wall;
}

/** A longer time with other hours would be an interval for each of its days. */
const MAX_CHANGED = 62;
/** Days looked at for people who work on a holiday, in all. */
const MAX_CHECKS = 500_000;

/** An exception; `shared`: it is one of the calendar for all, or of one that this stands on. */
type Exception = MspException & { readonly shared: boolean };

/** The exceptions of a calendar and its bases; a nearer one hides those below it. */
function exceptionsOf(calendar: WorkCalendar, all: WorkCalendar | null): Exception[] {
	let out: Exception[] = [];
	let shared = false;
	for (let c: WorkCalendar | null = calendar; c; c = c.base) {
		shared ||= c === all;
		const next: Exception[] = [];
		let i = 0;
		for (const e of c.exceptions) {
			let from = e.from;
			while (i < out.length && (out[i]?.to ?? 0) < from) i++;
			for (let k = i; k < out.length && (out[k]?.from ?? 0) <= e.to; k++) {
				const near = out[k] as Exception;
				if (near.from > from) next.push({ ...e, from, to: near.from - 1, shared });
				from = near.to + 1;
			}
			if (from <= e.to) next.push({ ...e, from, shared });
		}
		out = [...out, ...next].sort((a, b) => a.from - b.from);
	}
	return out;
}

export const labelOf = (calendar: string, exception: string): string =>
	[clean(calendar), clean(exception)].filter((s) => s !== '').join(': ');

/** Whether a day is off in one of the lists, all of it. */
export function daysOff(...lists: (readonly Off[])[]): (day: number) => boolean {
	const spans: [from: Wall, to: Wall][] = [];
	for (const { from, to } of lists.flat().sort((a, b) => a.from - b.from)) {
		const prev = spans[spans.length - 1];
		if (prev && from <= prev[1]) prev[1] = Math.max(prev[1], to);
		else spans.push([from, to]);
	}
	return (day) => {
		let [lo, hi] = [0, spans.length];
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if ((spans[mid]?.[1] ?? 0) < (day + 1) * DAY) lo = mid + 1;
			else hi = mid;
		}
		return (spans[lo]?.[0] ?? Infinity) <= day * DAY;
	};
}

/**
 * The days `first` to `last`, of `calendar`; not those that the plan has off for `all` already (`isOff`).
 * A holiday on a Saturday is not in the plan for all when the project has no work then, but it is for
 * someone who works on Saturdays.
 */
export function leavesOf(
	calendar: WorkCalendar,
	all: WorkCalendar | null,
	isOff: (day: number) => boolean,
	first: number,
	last: number,
	notes: Notes,
): Off[] {
	const out: Off[] = [];
	const add = (name: string, from: Wall, to: Wall): void => {
		const prev = out[out.length - 1];
		if (prev && prev.name === name && prev.to === from) out[out.length - 1] = { ...prev, to };
		else out.push({ name, from, to });
	};
	for (const e of exceptionsOf(calendar, all)) {
		const [from, to] = [Math.max(first, e.from), Math.min(last, e.to)];
		// What the plan has of them for all is whole, and other hours hold for all.
		if (from > to || (e.shared && (e.hours.length > 0 || isOff(from)))) continue;
		const name = clean(e.name);
		const usual = (day: number) => calendar.week[weekdayOf(day)] ?? [];
		if (e.hours.length === 0) {
			let used = false;
			for (let d = from; !used && d <= to; d++) used = usual(d).length > 0 && !isOff(d);
			if (used) add(name, from * DAY, (to + 1) * DAY);
			continue;
		}
		const label = labelOf(calendar.name, e.name);
		if (to - from >= MAX_CHANGED) {
			notes.add('changed-hours', label);
			continue;
		}
		let more = false;
		for (let d = from; d <= to; d++) {
			const off = isOff(d) ? [] : without(usual(d), e.hours);
			for (const [a, b] of off) add(name, d * DAY + a, d * DAY + b);
			more ||= minutesOf(without(e.hours, usual(d))) > 0;
		}
		if (more) notes.add('extra-working-time', label);
	}
	return out;
}

/** Tells whether a calendar has working time in the project's leave. */
export function holidayWork(holidays: readonly Off[]): (c: WorkCalendar) => boolean {
	let checks = 0;
	return (c) => {
		for (const h of holidays) {
			checks += (h.to - h.from) / DAY + 1;
			if (checks > MAX_CHECKS) return false;
			for (let d = Math.floor(h.from / DAY); d * DAY < h.to; d++)
				if (c.hoursOn(d).some(([a, b]) => d * DAY + a < h.to && d * DAY + b > h.from)) return true;
		}
		return false;
	};
}
