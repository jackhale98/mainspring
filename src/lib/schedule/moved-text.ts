// SPDX-License-Identifier: GPL-2.0-or-later
/** How the list of moved tasks says what moved (phase-5.md section 6). Display only: it reads the engine's minutes. */
import type { Minutes, ProjectInfo } from '../../engine/protocol';
import { formatMinutes, dayOf, yearOf, type GanttCalendar } from '../gantt/ticks';
import { scenariosStrings as S } from '../strings-scenarios';
import { isoAt } from './finish';
import type { TaskDiff } from './scenarios';

const DAY = 1440;

/** "+3 days", "−2 hours"; null when it is the same minute. */
export function shift(from: Minutes, to: Minutes): string | null {
	const by = Math.abs(to - from);
	if (by === 0) return null;
	const later = to > from;
	if (by >= DAY) return S.shift(Math.round(by / DAY), 'day', later);
	if (by >= 60) return S.shift(Math.round(by / 60), 'hour', later);
	return S.soon(later);
}

/** A task in one line: how far its end moved, else its start; `a` and `b` are the names of the scenarios. */
export function movedBy(d: TaskDiff, a: string, b: string): string {
	if (d.a.end === null || d.b.end === null || d.a.start === null || d.b.start === null)
		return S.onlyIn(d.a.end === null ? b : a);
	const end = shift(d.a.end, d.b.end);
	return end ?? S.starts(shift(d.a.start, d.b.start) ?? '');
}

/**
 * Two dates of the plan, as days; with their time when they are on the same day. An end is the last day
 * worked, so `ends` looks at the minute before it.
 */
export function dates(
	project: ProjectInfo,
	cal: GanttCalendar,
	a: Minutes | null,
	b: Minutes | null,
	ends: boolean,
): readonly [string, string] {
	const at = (m: Minutes): Minutes => (ends ? m - 1 : m);
	if (a !== null && b !== null && a !== b && dayOf(cal, at(a)) === dayOf(cal, at(b))) {
		const clock = new Intl.DateTimeFormat(cal.locale, {
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
			timeZone: project.timezone ?? 'UTC',
		});
		const time = (m: Minutes): string => clock.format(new Date(isoAt(project.start, m)));
		return [time(a), time(b)];
	}
	// The year only where it says something: the two dates are not in the same one.
	const plain = a !== null && b !== null && yearOf(cal, at(a)) === yearOf(cal, at(b));
	const day = (m: Minutes | null): string =>
		m === null ? S.noDate : formatMinutes(cal, at(m), plain ? 'month-day' : 'medium');
	return [day(a), day(b)];
}
