// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * My work (phase-5.md 5.1, ADR-0022): the tasks the engine booked one person on, by what they ask of
 * them. The first match wins: done; late (any mark); now (running at the status date, or in progress);
 * next (starts within ten working days); later. Being `responsible` for a task is not being booked on it.
 */
import type { Minutes } from '../../engine/protocol';
import type { WorkingTime } from '../schedule/working-time';
import type { ResourceId } from '../tjp/index';
import type { MineGroup, WorkItem } from './types';

/** How far ahead Next looks. */
export const NEXT_DAYS = 10;

export function mine(
	items: readonly WorkItem[],
	person: ResourceId,
	now: Minutes,
	wt: WorkingTime,
): ReadonlyMap<MineGroup, readonly WorkItem[]> {
	const until = wt.shiftDays(now, NEXT_DAYS, 'start');
	const groupOf = (i: WorkItem): MineGroup => {
		if (i.column === 'done') return 'done';
		if (i.late !== null) return 'late';
		if (i.column === 'doing') return 'now';
		if (i.start === null) return 'later';
		if (i.start <= now) return 'now';
		return i.start <= until ? 'next' : 'later';
	};
	const out: Record<MineGroup, WorkItem[]> = { late: [], now: [], next: [], later: [], done: [] };
	for (const i of items) if (i.people.includes(person)) out[groupOf(i)].push(i);
	// What comes first is first; the sort keeps the plan's order between equals.
	const byStart = (a: WorkItem, b: WorkItem): number =>
		(a.start ?? Infinity) - (b.start ?? Infinity) || 0;
	const byEnd = (a: WorkItem, b: WorkItem): number =>
		(a.end ?? Infinity) - (b.end ?? Infinity) || 0;
	out.late.sort(byEnd);
	out.now.sort(byEnd);
	out.next.sort(byStart);
	out.later.sort(byStart);
	return new Map(Object.entries(out) as [MineGroup, WorkItem[]][]);
}
