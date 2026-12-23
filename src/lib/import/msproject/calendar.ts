// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Working time as a calendar of the file gives it: its own days and exceptions, then its base's, then
 * Project's usual hours. A calendar without its own is its base.
 *
 * `before` and `after` count working minutes. They serve estimates only: how long the plan's frame has to
 * be, and whether something fits before a date (dates.ts). The dates come from TaskJuggler.
 */
import { DAY, USUAL, dayOf, tidy } from './fields';
import { weekdayOf } from './repeats';
import { clean } from './text';
import { WORDS } from './words';
import type { Hours, MspCalendar, MspException, Wall } from './types';

export const minutesOf = (h: Hours): number => h.reduce((sum, [a, b]) => sum + b - a, 0);
export const sameHours = (a: Hours, b: Hours): boolean =>
	a.length === b.length && a.every(([x, y], i) => b[i]?.[0] === x && b[i]?.[1] === y);

/** `hours` without those in `gone`. */
export function without(hours: Hours, gone: Hours): Hours {
	let left: (readonly [number, number])[] = [...hours];
	for (const [a, b] of gone)
		left = left.flatMap(([x, y]) =>
			b <= x || a >= y
				? [[x, y] as const]
				: [...(x < a ? [[x, a] as const] : []), ...(b < y ? [[b, y] as const] : [])],
		);
	return left;
}

const average = (week: readonly Hours[]): number => {
	const days = week.map(minutesOf).filter((m) => m > 0);
	return days.length === 0 ? 0 : days.reduce((a, b) => a + b, 0) / days.length;
};

/** TaskJuggler's times are on the five minutes at best. */
const STEP = 5;
const onStep = (h: Hours): Hours =>
	tidy(h.map(([a, b]) => [Math.round(a / STEP) * STEP, Math.round(b / STEP) * STEP] as const));
const isOnStep = (h: Hours): boolean => h.every((x) => x.every((t) => t % STEP === 0));
/** The hours of a day until midnight, and those after it, on the clock of the next day. */
const until = (h: Hours): Hours =>
	h.flatMap(([a, b]) => (a < DAY ? [[a, Math.min(b, DAY)] as const] : []));
const past = (h: Hours): Hours =>
	h.flatMap(([a, b]) => (b > DAY ? [[Math.max(a, DAY) - DAY, b - DAY] as const] : []));

/** No estimate looks further than this many days. */
export const MAX_DAYS = 40 * 366;

export class WorkCalendar {
	/** Working minutes from `first` to the start of each day. */
	private sums: number[] = [0];

	constructor(
		readonly name: string,
		readonly week: readonly Hours[],
		readonly exceptions: readonly MspException[],
		readonly base: WorkCalendar | null,
		/** The day the counting starts at; nothing before it is asked for. */
		private readonly first: number,
		/** Its days as the file has them: to the minute, and past midnight. */
		readonly exact: readonly Hours[] = week,
		/** Names of exceptions with hours past midnight, which end there. */
		readonly cut: readonly string[] = [],
		/** Some of its times are not on the five minutes. */
		readonly rounded = false,
	) {}
	/** How many calendars it stands on. */
	get depth(): number {
		return this.base ? this.base.depth + 1 : 0;
	}

	/** Working minutes of a usual working day, on average; 0 without one. */
	get perDay(): number {
		return average(this.week);
	}
	/** What a day in it is worth in the plan for a day in the file: 455 minutes for 7 h 36 min. */
	get scale(): number {
		return this.rounded && this.works ? this.perDay / average(this.exact) : 1;
	}
	/** Whether it ever has working time. */
	get works(): boolean {
		return this.perDay > 0;
	}
	/** Whether it has working time in the years from `t` on. */
	isOpen(t: Wall): boolean {
		return this.works && this.between(t, t + 5 * 365 * DAY) > 0;
	}
	exceptionOn(day: number): MspException | null {
		let [lo, hi] = [0, this.exceptions.length];
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if ((this.exceptions[mid]?.to ?? 0) < day) lo = mid + 1;
			else hi = mid;
		}
		const e = this.exceptions[lo];
		return e && e.from <= day ? e : (this.base?.exceptionOn(day) ?? null);
	}
	hoursOn(day: number): Hours {
		return this.exceptionOn(day)?.hours ?? this.week[weekdayOf(day)] ?? [];
	}
	/** The same without working time before `day`. */
	closedUntil(day: number, name: string): WorkCalendar {
		const off = [{ name, from: this.first, to: day - 1, hours: [] }];
		return new WorkCalendar(this.name, this.week, off, this, this.first);
	}
	private sum(day: number): number {
		const n = Math.min(Math.max(0, day - this.first), MAX_DAYS);
		for (let i = this.sums.length; i <= n; i++)
			this.sums.push((this.sums[i - 1] ?? 0) + minutesOf(this.hoursOn(this.first + i - 1)));
		return this.sums[n] ?? 0;
	}
	/** Working minutes before `t`. */
	before(t: Wall): number {
		const at = t - dayOf(t) * DAY;
		const today = this.hoursOn(dayOf(t)).reduce(
			(sum, [a, b]) => sum + Math.max(0, Math.min(at, b) - a),
			0,
		);
		return this.sum(dayOf(t)) + today;
	}
	between(from: Wall, to: Wall): number {
		return to <= from ? 0 : this.before(to) - this.before(from);
	}
	/** When `minutes` of work that starts at `t` are done, in whole minutes; null when that is out of sight. */
	after(t: Wall, minutes: number): Wall | null {
		const goal = this.before(t) + minutes;
		let [lo, hi] = [dayOf(t) - this.first, MAX_DAYS];
		// Doubling steps, so that only the days needed are counted.
		for (let step = 32; lo + step < hi; step *= 2)
			if (this.sum(this.first + lo + step) >= goal) hi = lo + step;
		if (this.sum(this.first + hi) < goal) return null;
		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1;
			if (this.sum(this.first + mid) >= goal) hi = mid;
			else lo = mid;
		}
		let left = goal - this.sum(this.first + lo);
		for (const [a, b] of this.hoursOn(this.first + lo)) {
			if (left <= b - a)
				return Math.max(t, (this.first + lo) * DAY + a + Math.ceil(Math.max(0, left)));
			left -= b - a;
		}
		return (this.first + lo + 1) * DAY;
	}
}

const USUAL_WEEK: readonly Hours[] = [0, 1, 2, 3, 4, 5, 6].map((d) => (d % 6 === 0 ? [] : USUAL));

function calendarOf(c: MspCalendar, base: WorkCalendar | null, from: number): WorkCalendar {
	const exact = c.week.map((h, d) => h ?? base?.exact[d] ?? USUAL_WEEK[d] ?? []);
	const week = exact.map((h, d) => onStep(tidy([...until(h), ...past(exact[(d + 6) % 7] ?? [])])));
	const cut = c.exceptions.filter((e) => past(e.hours).length > 0).map((e) => e.name);
	const rounded = ![...exact, ...c.exceptions.map((e) => e.hours)].every(isOnStep);
	const exceptions = c.exceptions.map((e) => ({ ...e, hours: onStep(until(e.hours)) }));
	const name = clean(c.name) || (base?.name ?? WORDS.calendar);
	return new WorkCalendar(name, week, exceptions, base, from, exact, cut, rounded);
}

/** The calendars of a file by id. A loop of bases ends at the calendar that closes it. */
export function calendarsOf(
	list: readonly MspCalendar[],
	from: number,
): (uid: number | null) => WorkCalendar | null {
	const files = new Map<number, MspCalendar>();
	for (const c of list) if (c.uid !== null && !files.has(c.uid)) files.set(c.uid, c);
	const made = new Map<number, WorkCalendar | null>();
	return function get(uid): WorkCalendar | null {
		if (uid === null) return null;
		const chain: MspCalendar[] = [];
		for (let at: number | null = uid; at !== null && !made.has(at) && chain.length < 100;) {
			const c = files.get(at);
			if (!c) break;
			made.set(at, null);
			chain.push(c);
			at = c.baseUid;
		}
		for (const c of chain.reverse()) {
			const found = c.baseUid === null ? null : (made.get(c.baseUid) ?? null);
			// Project's own calendars stand on one other at most.
			const base = found && found.depth < 4 ? found : null;
			const own = c.week.some((h) => h !== null) || c.exceptions.length > 0;
			made.set(c.uid as number, base && !own ? base : calendarOf(c, base, from));
		}
		return made.get(uid) ?? null;
	};
}

/** Monday to Friday, 8:00 to 12:00 and 13:00 to 17:00. */
export const usualCalendar = (from: number): WorkCalendar =>
	new WorkCalendar('', USUAL_WEEK, [], null, from);
