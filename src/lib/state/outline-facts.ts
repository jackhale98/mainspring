// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The second line of a row on the phone's Plan tab (polish 25; phase-4.md section 36, T32): when a
 * task runs, how big it is and how far along it is. Everything is read, nothing is computed: the
 * dates and `complete` are the newest good schedule result's, in the shown scenario, and the size
 * is the text's own words, as in the Gantt's task list (gantt/grid.ts). Loaded with the Plan tab,
 * never with the first screen.
 */
import type { ScheduleResult } from '../../engine/protocol';
import { createTimeZoneHost } from '../../engine/timezone';
import { shownScenario } from '../schedule/finish';
import { dayOf, type GanttCalendar } from '../gantt/ticks';
import { sizingOf } from '../gantt/grid';
import { scenarioChain } from '../schedule/scenarios';
import { memoZones } from '../gantt/zones';
import type { SymbolIndex, TaskId } from '../tjp/index';

export interface RowFacts {
	/** "Mar 2 – 13", with the year when the plan crosses one; null when it is not scheduled. */
	readonly dates: string | null;
	/** "5d effort", or null when the text gives it no size. */
	readonly size: string | null;
	/** `complete` in percent, or null when the plan does not say. */
	readonly complete: number | null;
}

const NONE: RowFacts = { dates: null, size: null, complete: null };
const DAY_MS = 86_400_000;
/** A day is the project's own, not the viewer's or UTC's: without zone data it would be UTC's. */
const zones = memoZones(createTimeZoneHost());

/** What each task's second line says; one function per result and index, cheap to call per row. */
export function rowFacts(
	result: ScheduleResult | null,
	index: SymbolIndex | null,
	locale?: string,
): (id: TaskId) => RowFacts {
	const project = result?.project ?? null;
	const scenario = result ? shownScenario(result) : null;
	const chain = scenarioChain(project, scenario);
	const tasks = new Map((result?.tasks ?? []).map((t) => [t.id, t]));
	const cal: GanttCalendar | null = project
		? {
				startEpoch: Date.parse(project.start) / 1000,
				env: { zone: project.timezone, zones },
				locale,
			}
		: null;
	const day = (c: GanttCalendar, minutes: number): Date => new Date(dayOf(c, minutes) * DAY_MS);
	let first = Infinity;
	let last = -Infinity;
	for (const t of result?.tasks ?? []) {
		const s = scenario === null ? undefined : t.scenarios[scenario];
		if (!s?.scheduled || s.start === null || s.end === null) continue;
		first = Math.min(first, s.start);
		last = Math.max(last, s.end);
	}
	const crosses =
		cal !== null &&
		first <= last &&
		day(cal, first).getUTCFullYear() !== day(cal, last).getUTCFullYear();
	const format = new Intl.DateTimeFormat(locale, {
		month: 'short',
		day: 'numeric',
		...(crosses ? { year: 'numeric' } : {}),
		timeZone: 'UTC',
	});
	return (id) => {
		const size = sizingOf(index?.tasks.get(id), chain)?.full ?? null;
		const s = scenario === null ? undefined : tasks.get(id)?.scenarios[scenario];
		if (!s) return size === null ? NONE : { ...NONE, size };
		// The end is the instant the work stops: the last day worked is the minute before it.
		const dates =
			cal !== null && s.scheduled && s.start !== null && s.end !== null
				? format.formatRange(day(cal, s.start), day(cal, Math.max(s.start, s.end - 1)))
				: null;
		return { dates, size, complete: s.complete };
	};
}
