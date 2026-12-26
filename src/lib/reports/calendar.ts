// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The plan's days as a calendar file (ADR-0031 #6; RFC 5545), for Outlook, Google Calendar and Apple
 * Calendar. TaskJuggler's own `icalreport` holds to-dos, which none of the three imports as days, so
 * this writes all-day events from the schedule on screen: a milestone on the day the app shows it, a
 * task from its first day to its last. All-day events have no time zone, so nobody's calendar moves them.
 *
 * An event's UID comes from the plan and the task, not from the dates: a file imported again moves the
 * events that are there where the calendar app does that by UID. They are written as free time, or a
 * month-long task would make a person look busy for it.
 */
import type { ScheduleResult, TaskResult } from '../../engine/protocol';
import { dayOf, type GanttCalendar } from '../gantt/ticks';
import { civilFromDays } from '../tjp/values';

export type CalendarWhat =
	| { readonly kind: 'milestones' }
	| { readonly kind: 'tasks' }
	/** What one person is booked on. */
	| { readonly kind: 'person'; readonly id: string };

export interface CalendarInput {
	readonly result: ScheduleResult;
	/** The scenario on screen. */
	readonly scenario: string;
	readonly calendar: GanttCalendar;
	readonly what: CalendarWhat;
}

export interface CalendarDay {
	readonly task: TaskResult;
	/** Days since 1970-01-01, both included. */
	readonly from: number;
	readonly to: number;
}

export const CALENDAR_TYPE = 'text/calendar;charset=utf-8';

/** The events of the file, in the plan's order. Groups are left out: their subtasks say the same. */
export function calendarDays(i: CalendarInput): CalendarDay[] {
	const groups = new Set(i.result.tasks.map((t) => t.parent));
	const { what } = i;
	return i.result.tasks.flatMap((task) => {
		const s = task.scenarios[i.scenario];
		if (groups.has(task.id) || !s?.scheduled || s.start === null || s.end === null) return [];
		if (what.kind === 'milestones' && !task.milestone) return [];
		if (what.kind === 'person' && !s.allocated.includes(what.id)) return [];
		const from = dayOf(i.calendar, s.start);
		const to = task.milestone ? from : dayOf(i.calendar, Math.max(s.start, s.end - 1));
		return [{ task, from, to }];
	});
}

/** The people with work in the scenario, for the choice of one: in the plan's order. */
export function calendarPeople(
	result: ScheduleResult,
	scenario: string,
): { readonly id: string; readonly name: string }[] {
	const busy = new Set(result.tasks.flatMap((t) => t.scenarios[scenario]?.allocated ?? []));
	return result.resources.filter((r) => busy.has(r.id)).map(({ id, name }) => ({ id, name }));
}

/** The file. `at` is the moment it is made, which the format asks for. */
export function calendarFile(i: CalendarInput, at: Date): string {
	const plan = i.result.project;
	const names = new Map(i.result.tasks.map((t) => [t.id, t]));
	const groupsOf = (t: TaskResult): string[] => {
		const out: string[] = [];
		for (let p = t.parent; p !== null; p = names.get(p)?.parent ?? null)
			out.unshift(names.get(p)?.name ?? p);
		return out;
	};
	const key = fingerprint(`${plan?.id ?? ''}\n${plan?.name ?? ''}`);
	const stamp = `${at.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Mainspring//Mainspring//EN',
		'CALSCALE:GREGORIAN',
		'METHOD:PUBLISH',
		`X-WR-CALNAME:${escaped(plan?.name ?? '')}`,
	];
	for (const { task, from, to } of calendarDays(i))
		lines.push(
			'BEGIN:VEVENT',
			`UID:${task.id}.${key}@mainspring`,
			`DTSTAMP:${stamp}`,
			`DTSTART;VALUE=DATE:${date(from)}`,
			// The day after the last one: the format's end is not part of the event.
			`DTEND;VALUE=DATE:${date(to + 1)}`,
			`SUMMARY:${escaped(task.name)}`,
			`DESCRIPTION:${escaped([plan?.name ?? '', ...groupsOf(task)].filter((n, k, all) => n !== '' && n !== all[k - 1]).join(' › '))}`,
			'TRANSP:TRANSPARENT',
			'END:VEVENT',
		);
	lines.push('END:VCALENDAR');
	return lines.map((l) => `${folded(l)}\r\n`).join('');
}

function date(day: number): string {
	const { year, month, day: d } = civilFromDays(day);
	const two = (n: number): string => String(n).padStart(2, '0');
	return `${String(year).padStart(4, '0')}${two(month)}${two(d)}`;
}

function escaped(text: string): string {
	return text
		.replace(/[\\;,]/g, '\\$&')
		.replace(/\r\n?|\n/g, '\\n')
		.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/** At most 75 bytes a line, never through a character; what goes on starts with a space. */
function folded(line: string): string {
	const bytes = new TextEncoder();
	let out = '';
	let n = 0;
	for (const c of line) {
		const size = bytes.encode(c).length;
		if (n + size > 75) {
			out += '\r\n ';
			n = 1;
		}
		out += c;
		n += size;
	}
	return out;
}

/** FNV-1a: enough to tell two plans apart whose tasks are called the same. */
function fingerprint(text: string): string {
	let h = 0x811c9dc5;
	for (const b of new TextEncoder().encode(text)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
	return h.toString(16).padStart(8, '0');
}
