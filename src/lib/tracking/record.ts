// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The days of a record of work (phase-5.md, release 4): what the form proposes, and what it writes. Days
 * are the plan's own (its time zone), `2026-03-16`, and the last day counts whole. Work can be recorded up
 * to the status date, so on the status date's own day it ends at that time. This only reads and writes
 * dates: what is refused is the edit API's to say (tjp/edit/bookings-checks.ts), what is booked the engine's.
 */
import type { Minutes, ProjectInfo } from '../../engine/protocol';
import { dayOf, formatMinutes, midnightOf, type GanttCalendar } from '../gantt/ticks';
import { civilFromDays, daysFromCivil, epochToLocal } from '../tjp/values/civil';
import { dateFromEpoch, epochAt, printTjDate } from '../tjp/values/date';

type Intervals = ReadonlyArray<readonly [start: Minutes, end: Minutes]>;

/** The days work can be recorded for: from the plan's first to the last that had begun by the status date. */
export interface Recordable {
	readonly first: string;
	readonly last: string;
}

export interface RecordForm {
	readonly from: string;
	readonly to: string;
	/** `HH:MM`, or '' for the whole day. */
	readonly fromTime: string;
	readonly toTime: string;
}

export type RecordRefusal =
	'no-day' | 'backwards' | 'after-status' | 'before-plan' | 'recorded' | 'day-off';

const two = (n: number): string => String(n).padStart(2, '0');
const iso = (day: number): string => {
	const c = civilFromDays(day);
	return `${String(c.year).padStart(4, '0')}-${two(c.month)}-${two(c.day)}`;
};
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayNumber = (text: string): number | null => {
	const m = DAY.exec(text);
	return m ? daysFromCivil(Number(m[1]), Number(m[2]), Number(m[3])) : null;
};
const TIME = /^(\d{2}):(\d{2})/;
const minutesOf = (time: string): number => {
	const m = TIME.exec(time);
	return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

/** The status date, on the plan's time steps. */
const statusMinute = (p: ProjectInfo): Minutes => {
	const at = Math.floor((Date.parse(p.now) - Date.parse(p.start)) / 60_000);
	return Math.floor(at / p.timingResolutionMin) * p.timingResolutionMin;
};

/** Null when the status date is not after the plan's start: there is no past to record. */
export function recordable(p: ProjectInfo, cal: GanttCalendar): Recordable | null {
	const now = statusMinute(p);
	if (now <= 0) return null;
	const end = Math.round((Date.parse(p.end) - Date.parse(p.start)) / 60_000);
	return { first: iso(dayOf(cal, 0)), last: iso(dayOf(cal, Math.min(now, end) - 1)) };
}

/**
 * What the form starts with: from where the person's records on this task end, else from the task's start,
 * to its end or the status date, whichever is first.
 */
export function proposed(
	r: Recordable,
	cal: GanttCalendar,
	task: { readonly start: Minutes | null; readonly end: Minutes | null },
	recorded: Intervals,
): RecordForm {
	const first = dayNumber(r.first) ?? 0;
	const last = dayNumber(r.last) ?? 0;
	const clamp = (d: number): number => Math.min(Math.max(d, first), last);
	const done = recorded.at(-1)?.[1] ?? null;
	// Midnight begins the next day; a record that ends within a day leaves the rest of it.
	const from = clamp(
		done !== null ? dayOf(cal, done) : task.start === null ? last : dayOf(cal, task.start),
	);
	const ends = done === null && task.end !== null ? clamp(dayOf(cal, task.end - 1)) : last;
	return { from: iso(from), to: iso(Math.max(from, ends)), fromTime: '', toTime: '' };
}

/**
 * The dates `addBooking` takes, or why there are none. `working` is the person's working time: days
 * without any would be written and book nothing.
 */
export function recordedDates(
	form: RecordForm,
	p: ProjectInfo,
	cal: GanttCalendar,
	recorded: Intervals,
	working: Intervals,
): { readonly start: string; readonly end: string } | RecordRefusal {
	const [a, b] = [dayNumber(form.from), dayNumber(form.to)];
	if (a === null || b === null) return 'no-day';
	const now = statusMinute(p);
	let start = midnightOf(cal, a) + minutesOf(form.fromTime);
	let end =
		form.toTime === '' ? midnightOf(cal, b + 1) : midnightOf(cal, b) + minutesOf(form.toTime);
	if (end <= start) return 'backwards';
	if (start >= now) return 'after-status';
	if (form.toTime === '') end = Math.min(end, now);
	if (end > now) return 'after-status';
	if (end <= 0) return 'before-plan';
	// The plan may begin within its first day.
	if (form.fromTime === '') start = Math.max(start, 0);
	if (start < 0) return 'before-plan';
	// A whole day of which the morning is recorded: the rest of it.
	if (form.fromTime === '') {
		for (const [s, e] of recorded) if (s <= start && start < e) start = e;
		if (start >= end) return 'recorded';
	}
	if (!working.some(([s, e]) => s < end && start < e)) return 'day-off';
	const text = (m: Minutes): string | null => {
		const d = dateFromEpoch(epochAt(m, cal.startEpoch), cal.env);
		const t = d && printTjDate(d);
		return t?.ok ? t.value : null;
	};
	const [from, to] = [text(start), text(end)];
	return from === null || to === null ? 'no-day' : { start: from, end: to };
}

/** A record as a line of the list: "Mar 9 – Mar 11" for whole days, with the times otherwise. */
export function recordText(cal: GanttCalendar, start: Minutes, end: Minutes): string {
	const clock = (m: Minutes): string => {
		const f = epochToLocal(epochAt(m, cal.startEpoch), cal.env);
		return f ? `${two(f.hour)}:${two(f.minute)}` : '00:00';
	};
	const [a, b] = [clock(start), clock(end)];
	const first = formatMinutes(cal, start, 'month-day');
	const last = formatMinutes(cal, end - 1, 'month-day');
	const whole = a === '00:00' && b === '00:00';
	if (first === last) return whole ? first : `${first}, ${a} – ${b}`;
	return whole ? `${first} – ${last}` : `${first}, ${a} – ${last}, ${b}`;
}
