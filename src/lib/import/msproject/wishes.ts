// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The dates the file sets for a task itself: its constraint, its deadline, and the start of one that is
 * planned by hand. What they become in the plan depends on its links; dates.ts decides that.
 */
import { DAY, isoWall } from './fields';
import { groupsOf, isGroup, type Item } from './model';
import type { Notes } from './notes';
import type { Grid } from './size';
import type { MspProject, Wall } from './types';

/** TaskJuggler reads the years 1970 to 2035; a day is left on both sides for the time zone. */
const FIRST: Wall = DAY;
const LAST: Wall = 24_105 * DAY;
/** Dates this far from the project's start are mistakes, and would make the plan's frame huge. */
const YEARS_BEFORE = 5;
const YEARS_AFTER = 20;

export interface Wish {
	/** No earlier than this; or, when `hard`, on it. */
	readonly start: { readonly at: Wall; readonly hard: boolean } | null;
	/** Must finish on it. */
	readonly finish: Wall | null;
	/** As late as possible. */
	readonly late: boolean;
}
export const NO_WISH: Wish = { start: null, finish: null, late: false };

const inYears = (t: Wall | null): t is Wall => t !== null && t >= FIRST && t <= LAST;

/** The project's start; without one in the file, its first task's. */
export function startOf(p: MspProject, items: readonly Item[], notes: Notes): Wall {
	if (inYears(p.start)) return p.start;
	if (p.start !== null) notes.add('date-range', isoWall(p.start).slice(0, 10));
	let first: Wall | null = null;
	for (const { task } of items)
		if (inYears(task?.start ?? null) && (first === null || (task?.start ?? 0) < first))
			first = task?.start ?? null;
	// 2026-01-05, a Monday, when the file has no date at all.
	return first ?? [p.status, p.saved].find(inYears) ?? 20_458 * DAY + 480;
}

/** Reads them, and puts the limits (`maxstart`, `minend`, `maxend`) on the items. */
export function wishesOf(
	p: MspProject,
	items: readonly Item[],
	start: Wall,
	grid: Grid,
	notes: Notes,
): ReadonlyMap<Item, Wish> {
	const out = new Map<Item, Wish>();
	const [first, last] = [
		Math.max(FIRST, start - YEARS_BEFORE * 365 * DAY),
		Math.min(LAST, start + YEARS_AFTER * 365 * DAY),
	];
	/** The first start of a task in each group, as Project has it. */
	const earliest = new Map<Item, Wall>();
	for (const item of items)
		if (!isGroup(item) && item.task?.start != null)
			for (const g of groupsOf(item))
				earliest.set(g, Math.min(earliest.get(g) ?? Infinity, item.task.start));
	for (const item of items) {
		const t = item.task;
		if (!t) continue;
		const usable = (at: Wall | null): Wall | null => {
			if (at === null) return null;
			if (at < first || at > last) {
				notes.add('date-range', item.name);
				return null;
			}
			if (grid.isOff(at)) notes.once('rounded', item, item.name);
			return grid.date(at);
		};
		item.maxend = usable(t.deadline);
		const by = (at: Wall | null): void => {
			if (at !== null) item.maxend = item.maxend === null ? at : Math.min(at, item.maxend);
		};
		const point = item.size.kind === 'milestone';
		if (isGroup(item)) {
			// Its priority would be that of the tasks in it here; in Project they have their own.
			if ((t.priority ?? 500) !== 500) notes.add('group-priority', item.name);
			if (t.manual) {
				notes.add('manual-summary', item.name);
				const at = usable(t.start);
				if (at !== null && at <= (earliest.get(item) ?? Infinity))
					out.set(item, { ...NO_WISH, start: { at, hard: false } });
				continue;
			}
			// Project gives a group two of the constraints; the others follow from the tasks in it.
			if (t.constraint === 4) {
				const at = usable(t.constraintDate);
				if (at !== null) out.set(item, { ...NO_WISH, start: { at, hard: false } });
			} else if (t.constraint === 7) by(usable(t.constraintDate));
			else if (t.constraint !== 0 && !(t.constraint === 1 && p.fromFinish))
				notes.add('group-constraint', item.name);
			continue;
		}
		const wish = (hard: boolean, date: Wall | null): void => {
			const at = usable(date);
			if (at === null) return;
			// Project does start a task before the project when its own date says so.
			const early = at < start && t.start !== null && t.start < start;
			out.set(item, { ...NO_WISH, start: { at, hard: hard || early } });
		};
		const date = t.constraintDate;
		if (t.manual) wish(true, t.start);
		else if (t.constraint === 1) {
			// In a project planned from its finish, every task is as late as possible until one says otherwise.
			if (!p.fromFinish) out.set(item, { ...NO_WISH, late: true });
		} else if (t.constraint === 2 || (t.constraint === 3 && point)) wish(true, date);
		else if (t.constraint === 4 || (t.constraint === 6 && point)) wish(false, date);
		else if (t.constraint === 3) {
			const finish = usable(date);
			if (finish !== null) out.set(item, { ...NO_WISH, finish });
		} else if (t.constraint === 5) item.maxstart = usable(date);
		else if (t.constraint === 6) {
			item.minend = usable(date);
			if (item.minend !== null) notes.add('finish-no-earlier', item.name);
		} else if (t.constraint === 7) by(usable(date));
	}
	return out;
}
