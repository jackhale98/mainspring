// SPDX-License-Identifier: GPL-2.0-or-later
/** How the list of moved tasks says what moved (phase-5.md section 6). Display only: it reads the engine's minutes. */
import type { Minutes, ProjectInfo } from '../../engine/protocol';
import { formatMinutes, dayOf, yearOf, type GanttCalendar } from '../gantt/ticks';
import { scenariosStrings as S } from '../strings-scenarios';
import { isoAt } from './finish';
import { shift } from './shift';
import type { TaskDiff } from './compare';

/**
 * A task in one line: how far its end moved, else its start; `a` and `b` name what is compared. One of them
 * may not have the task: it was added or removed since.
 */
export function movedBy({ a: from, b: to }: TaskDiff, a: string, b: string): string {
	if (!from) return S.new;
	if (!to) return S.removed;
	if (from.end === null || to.end === null || from.start === null || to.start === null)
		return S.onlyIn(from.end === null ? b : a);
	return shift(from.end, to.end) ?? S.starts(shift(from.start, to.start) ?? S.same);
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
