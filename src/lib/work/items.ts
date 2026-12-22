// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The cards of the board (phase-5.md 5.1, ADR-0022). Recorded progress picks the column; the status
 * date marks what is late:
 * - none or 0 is Not started, 100 is Done, anything between is In progress. A task whose dates have
 *   passed but which says nothing stays in Not started: moving it by the calendar would call work
 *   done that nobody has said is done.
 * - `now` is the result's own (`project.now`), never the browser's clock, so that the board and the
 *   schedule agree. Not done and `end <= now` is overdue; not started and `start < now` should have
 *   started; overdue wins.
 */
import type { Minutes, ProjectInfo, ScheduleResult, TaskResult } from '../../engine/protocol';
import type { BoardColumn, LateMark, WorkItem } from './types';

export function columnOf(recorded: number | null): BoardColumn {
	if (recorded === null || recorded <= 0) return 'todo';
	return recorded >= 100 ? 'done' : 'doing';
}

/** The status date in minutes since the project start, as every date of the result. */
export const nowOf = (p: Pick<ProjectInfo, 'start' | 'now'>): Minutes =>
	Math.round((Date.parse(p.now) - Date.parse(p.start)) / 60_000);

export function lateOf(
	column: BoardColumn,
	start: Minutes | null,
	end: Minutes | null,
	now: Minutes,
): LateMark | null {
	if (column === 'done') return null;
	if (end !== null && end <= now) return 'overdue';
	return column === 'todo' && start !== null && start < now ? 'should-have-started' : null;
}

/** The tasks without subtasks, in plan order, as the shown scenario has them. */
export function workItems(r: ScheduleResult, scenario: string): readonly WorkItem[] {
	if (!r.project) return [];
	const now = nowOf(r.project);
	const byId = new Map(r.tasks.map((t) => [t.id, t]));
	const groups = new Set(r.tasks.flatMap((t) => (t.parent === null ? [] : [t.parent])));
	const paths = new Map<string | null, readonly string[]>([[null, []]]);
	const pathTo = (id: string | null): readonly string[] => {
		const known = paths.get(id);
		if (known) return known;
		const group = byId.get(id as string);
		const path = group ? [...pathTo(group.parent), group.name] : [];
		paths.set(id, path);
		return path;
	};
	const item = (t: TaskResult): WorkItem => {
		const s = t.scenarios[scenario];
		const start = s?.scheduled ? s.start : null;
		const end = s?.scheduled ? s.end : null;
		const recorded = s?.complete ?? null;
		const column = columnOf(recorded);
		return {
			task: t.id,
			name: t.name,
			path: pathTo(t.parent),
			milestone: t.milestone,
			start,
			end,
			recorded,
			expected: s?.expectedComplete ?? null,
			column,
			late: lateOf(column, start, end, now),
			people: s?.allocated ?? [],
		};
	};
	return r.tasks.filter((t) => !groups.has(t.id)).map(item);
}

/** The item as it is once `percent` is recorded: what a move shows until the engine has answered. */
export function withRecorded(item: WorkItem, percent: number, now: Minutes): WorkItem {
	const column = columnOf(percent);
	return {
		...item,
		recorded: percent,
		column,
		late: lateOf(column, item.start, item.end, now),
	};
}

/**
 * What a move writes; null when the card is already there, and for a milestone's In progress, which it
 * does not have. In progress is the smallest step the app has (5), or 95 from Done, as the Gantt's keys.
 * Not started writes 0, it does not remove `complete`: without it TaskJuggler's reports guess from the dates.
 */
export function percentFor(to: BoardColumn, item: WorkItem): number | null {
	if (to === item.column) return null;
	if (to === 'done') return 100;
	if (to === 'todo') return 0;
	if (item.milestone) return null;
	return item.column === 'done' ? 95 : 5;
}
