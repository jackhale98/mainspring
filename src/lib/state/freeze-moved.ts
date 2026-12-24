// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The tasks that would move, as the freeze sheet lists them: for each the start and the finish that differ,
 * as days of the plan's zone, and as times where the day stays. Nothing is computed here: both are the
 * engine's, from before and after (freeze-types.ts `MovedTask`, minutes since the project's start).
 */
import type { ProjectInfo } from '../../engine/protocol';
import { createTimeZoneHost } from '../../engine/timezone';
import { dayOf, type GanttCalendar } from '../gantt/ticks';
import { memoZones } from '../gantt/zones';
import { freezeStrings } from '../strings-freeze';
import type { MovedTask } from '../tjp/edit/freeze-types';
import type { SymbolIndex } from '../tjp/index';

export interface Change {
	readonly from: string;
	readonly to: string;
}
export interface MovedRow {
	readonly task: string;
	readonly name: string;
	/** Null where it stays. */
	readonly start: Change | null;
	readonly finish: Change | null;
}

const zones = memoZones(createTimeZoneHost());
const DAY_MS = 86_400_000;

export function movedRows(
	moved: readonly MovedTask[],
	index: SymbolIndex,
	project: Pick<ProjectInfo, 'start' | 'timezone'>,
	locale?: string,
): MovedRow[] {
	const startEpoch = Date.parse(project.start) / 1000;
	const cal: GanttCalendar = { startEpoch, env: { zone: project.timezone, zones }, locale };
	const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
	const time = new Intl.DateTimeFormat(locale, {
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		timeZone: project.timezone ?? 'UTC',
	});
	/** `end`: a finish is the instant the work stops, so its day is the minute before. */
	const change = (a: number | null, b: number | null, end: 0 | 1): Change | null => {
		if (a === b) return null;
		const none = freezeStrings.sheet.unscheduled;
		const days = (m: number | null): string =>
			m === null ? none : day.format(dayOf(cal, m - end) * DAY_MS);
		const at = (m: number | null): string =>
			m === null ? none : time.format((startEpoch + m * 60) * 1000);
		const [from, to] = [days(a), days(b)];
		return from === to ? { from: at(a), to: at(b) } : { from, to };
	};
	return moved.map((m) => ({
		task: m.task,
		name: index.tasks.get(m.task)?.name ?? m.task,
		start: change(m.from.start, m.to.start, 0),
		finish: change(m.from.end, m.to.end, 1),
	}));
}
