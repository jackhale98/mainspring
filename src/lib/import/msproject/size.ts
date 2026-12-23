// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * How long each task takes, as TaskJuggler says it, and the plan's finest time (`timingresolution`).
 *
 * Work with people is `effort`: their time decides how long it takes. A fixed duration is `length`, or
 * `duration` for elapsed time, and its people are booked for it; so is a task without people. Project's
 * own flag for a milestone may stand on a task of some length, which TaskJuggler has no word for.
 */
import type { WorkCalendar } from './calendar';
import { DAY } from './fields';
import { isGroup, type Crew, type Item, type Person, type Size } from './model';
import type { Notes } from './notes';
import type { Work } from './people';
import type { Hours, MspProject, MspTask } from './types';

/** Longer than this, a task would not fit in any plan (frame.ts). */
export const MAX_MINUTES = 25 * 365 * DAY;
const STEPS = [60, 30, 15, 5] as const;

/** Rounds to the plan's finest time. */
export class Grid {
	constructor(readonly step: number) {}
	/** At least one step: TaskJuggler refuses less. */
	size(minutes: number): number {
		return Math.max(1, Math.round(minutes / this.step)) * this.step;
	}
	gap(minutes: number): number {
		return Math.round(minutes / this.step) * this.step;
	}
	date(at: number): number {
		return this.gap(at);
	}
	isOff(minutes: number): boolean {
		return Math.abs(minutes / this.step - Math.round(minutes / this.step)) > 0.001;
	}
}

/**
 * The coarsest step that keeps the times of the file: 60, TaskJuggler's own, 30 or 15; and 5 only for
 * working hours, as each step makes the schedule slower. `most` is what the time zone allows.
 */
export function gridOf(
	p: MspProject,
	calendars: readonly WorkCalendar[],
	works: ReadonlyMap<number, Work>,
	most: number,
): Grid {
	let at = STEPS.findIndex((s) => s <= most);
	const fit = (value: number | null, finest: number): void => {
		if (value === null) return;
		while ((STEPS[at] ?? 0) > finest && Math.abs(value % (STEPS[at] ?? 1)) > 0.001) at++;
	};
	const hours = (h: Hours): void => h.forEach((x) => x.forEach((t) => fit(t, 5)));
	for (const c of calendars) {
		c.week.forEach(hours);
		c.exceptions.forEach((e) => hours(e.hours));
	}
	for (const t of p.tasks) {
		for (const v of [t.duration, t.work, t.constraintDate, t.deadline]) fit(v, 15);
		if (t.manual) fit(t.start, 15);
		for (const l of t.links) if (!l.percent) fit(l.lag, 15);
	}
	for (const w of works.values()) {
		fit(w.minutes, 15);
		for (const c of w.crew) fit(c.limit, 15);
	}
	return new Grid(STEPS[at] ?? 5);
}

function lengthOf(item: Item, t: MspTask, usual: WorkCalendar, notes: Notes): Size {
	const span = t.start !== null && t.finish !== null && t.finish > t.start ? t.finish - t.start : 0;
	const between = span > 0 ? usual.between(t.start ?? 0, t.finish ?? 0) : 0;
	let minutes = t.duration;
	if (minutes === null) {
		notes.add('no-duration', item.name);
		minutes = t.elapsed ? span : between;
		if (minutes === 0 && !t.milestone) minutes = usual.perDay;
	}
	if (minutes === 0) return { kind: 'milestone' };
	if (t.elapsed) return { kind: 'duration', minutes };
	// Planned by hand from one date to another, over a weekend it does not count.
	if (t.manual && span > 0 && Math.abs(between - minutes) > 1)
		return { kind: 'duration', minutes: span };
	return { kind: 'length', minutes };
}

/** Whether each person's work goes with their share, as TaskJuggler will divide it. */
const isEven = (w: Work): boolean =>
	w.crew.every((c) => {
		const all = w.crew.reduce((sum, x) => sum + rateOf(x), 0);
		return Math.abs((w.minutes * rateOf(c)) / all - (w.by.get(c.person) ?? 0)) <= w.minutes * 0.05;
	});

/** Whether the file has other work for a task planned by its duration than its people do in that time. */
function isUnused(t: MspTask, size: Size, work: Work | undefined, usual: WorkCalendar): boolean {
	const said = work?.minutes || (t.work ?? 0);
	if (said === 0) return false;
	const time = 'minutes' in size ? size.minutes : 0;
	const days = size.kind === 'duration' ? (time / DAY) * usual.perDay : time;
	// Without people it is one of them, whoever that will be.
	const rate = work ? work.crew.reduce((sum, c) => sum + rateOf(c), 0) : 1;
	const isIt = (minutes: number): boolean => Math.abs(minutes - said) <= said * 0.05;
	if (isIt(days * rate)) return false;
	// Someone with shorter days or time off does less in it.
	const { start, finish } = t;
	if (!work || start === null || finish === null) return true;
	return !isIt(
		work.crew.reduce((sum, c) => sum + rateOf(c) * c.person.calendar.between(start, finish), 0),
	);
}

export function sizesOf(
	items: readonly Item[],
	works: ReadonlyMap<number, Work>,
	usual: WorkCalendar,
	grid: Grid,
	notes: Notes,
	owner: (item: Item) => boolean,
): void {
	for (const item of items) {
		const t = item.task;
		if (!t || isGroup(item)) continue;
		const work = t.uid === null || !owner(item) ? undefined : works.get(t.uid);
		const minutes = work ? work.minutes || (t.work ?? 0) : 0;
		let size: Size;
		if (work && minutes > 0 && !t.fixedDuration && !t.elapsed) {
			size = { kind: 'effort', minutes };
			if (work.minutes > 0 && !isEven(work)) notes.add('uneven-work', item.name);
		} else size = lengthOf(item, t, usual, notes);
		if (size.kind === 'milestone') {
			for (const c of work?.crew ?? [])
				notes.add('milestone-people', `${item.name}: ${c.person.name}`);
		} else {
			if (t.milestone) notes.add('long-milestone', item.name);
			item.crew = (work?.crew ?? []).map((c) => {
				if (c.limit !== null && grid.isOff(c.limit)) notes.once('rounded', item, item.name);
				return { ...c, limit: c.limit === null ? null : grid.size(c.limit) };
			});
		}
		if (size.kind !== 'effort' && isUnused(t, size, work, usual))
			notes.add('unused-work', item.name);
		if ('minutes' in size) {
			if (grid.isOff(size.minutes)) notes.once('rounded', item, item.name);
			if (size.minutes > MAX_MINUTES) notes.once('too-long', item, item.name);
			size = { ...size, minutes: grid.size(Math.min(size.minutes, MAX_MINUTES)) };
		}
		item.size = size;
	}
}

/** What part of the day a person has for a task, with their own limit. */
export const partOf = (c: Crew): number =>
	Math.min(c.share, c.person.limit === null ? 1 : c.person.limit / c.person.perDay);
/** The work they do in a working hour of theirs, over the day. */
export const rateOf = (c: Crew): number => partOf(c) * c.person.efficiency;

/** Adds up the time of each person in the plan; `Person.load`. */
export function loadsOf(items: readonly Item[], usual: WorkCalendar): void {
	for (const item of items) {
		const { size, crew } = item;
		if (!('minutes' in size)) continue;
		const all = crew.reduce((sum, c) => sum + rateOf(c), 0);
		const length = size.kind === 'duration' ? (size.minutes / DAY) * usual.perDay : size.minutes;
		for (const c of crew)
			add(c.person, (size.kind === 'effort' ? size.minutes / all : length) * partOf(c));
	}
	function add(p: Person, minutes: number): void {
		p.load += minutes;
	}
}
