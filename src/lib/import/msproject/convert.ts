// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A plan of Microsoft Project as an ordinary TaskJuggler plan (ADR-0027; phase-5.md, release 7), with what
 * was left out as `notes` and Project's own dates to compare with. It writes what makes the dates, not the
 * dates. Every result must schedule: what TaskJuggler would refuse is left out here, never written.
 */
import { baselinesPath } from '../../baselines/path';
import { planId } from '../../tjp/new-plan';
import type { WorkspacePath } from '../../workspace/paths';
import { baselinesText } from './baselines';
import { accountsText, costsOf } from './costs';
import { calendarsOf, usualCalendar, type WorkCalendar } from './calendar';
import { datesOf } from './dates';
import { DAY, dayOf } from './fields';
import { estimate, MAX_YEARS, yearsFor, type Estimate } from './frame';
import { labelOf } from './leaves';
import { linksOf, noteLink } from './links';
import { mendLoops } from './loops';
import { isGroup, type Item } from './model';
import { Notes } from './notes';
import { outline } from './outline';
import { peopleOf, workOf } from './people';
import { holidayText, personText, projectText, shiftText, taskText, type Texts } from './print';
import { gridOf, loadsOf, sizesOf } from './size';
import { clean } from './text';
import { timeOff } from './timeoff';
import type { Imported, ImportedDates, MspProject, Wall } from './types';
import { startOf, wishesOf, type Wish } from './wishes';
import { WORDS } from './words';
import { headDate, zoneOf } from './zone';

const ENTRY: WorkspacePath = 'plan.tjp';

/** The things of the file no part of the plan has a place for. */
function noteRest(p: MspProject, items: readonly Item[], notes: Notes): void {
	// A field is one, on however many tasks it has a value.
	const fields = new Set<number>();
	const count = (ids: readonly number[]): void => ids.forEach((id) => fields.add(id));
	for (const { task, name } of items) {
		if (!task) continue;
		task.extras.forEach((kind) => notes.add(kind, name));
		if (task.subproject) notes.add('subproject', name);
		if (task.calendarUid !== null) notes.add('task-calendar', name);
		count(task.fields);
	}
	p.resources.forEach((r) => count(r.fields));
	p.assignments.forEach((a) => count(a.fields));
	for (const id of [...fields].sort((a, b) => a - b))
		notes.add('custom-field', p.fieldNames.get(id) ?? WORDS.field(id));
	if (p.notes) notes.count('project-notes');
	if (p.fromFinish) notes.count('scheduled-from-finish');
}

/** What stays in a plan that does not fit: nothing longer than this, in years, then less and less. */
const CAPS = [5, 1, 0.25, 0.05, 0.01, 0];

/** Takes the longest tasks and lags out of a plan that would not end in `MAX_YEARS`, until it does. */
function shorten(
	items: readonly Item[],
	end: () => Estimate | null,
	first: Wall,
	notes: Notes,
): Estimate {
	const fits = (e: Estimate | null): e is Estimate =>
		e !== null && yearsFor(first, e.last, []) <= MAX_YEARS;
	let now = end();
	for (const cap of CAPS) {
		if (fits(now)) return now;
		/** Working time takes about four times as long. */
		const isLong = (minutes: number, elapsed: boolean): boolean =>
			minutes * (elapsed ? 1 : 4) > cap * 365 * DAY;
		for (const item of items) {
			if ('minutes' in item.size && isLong(item.size.minutes, item.size.kind === 'duration')) {
				[item.size, item.crew] = [{ kind: 'milestone' }, []];
				notes.once('too-long', item, item.name);
			}
			for (const l of item.links)
				if (l.gap > 0 && isLong(l.gap, l.elapsed)) {
					l.gap = 0;
					noteLink(notes, 'long-lag', l);
				}
		}
		for (const { links } of items)
			for (const l of links) if (l.from.size.kind === 'milestone') l.type = 'fs';
		now = end();
	}
	return now ?? { last: first, of: () => first };
}

/**
 * The file with working time in the plan's measure: a day of 7 h 36 min is 455 minutes here, as TaskJuggler's
 * times are on the five minutes. Two days stay two days, and do not run into a third.
 */
function scaled(p: MspProject, scale: number): MspProject {
	if (scale === 1) return p;
	const to = <T extends number | null>(m: T): T | number =>
		m === null ? m : Math.round(m * scale * 1000) / 1000;
	return {
		...p,
		tasks: p.tasks.map((t) => ({
			...t,
			duration: t.elapsed ? t.duration : to(t.duration),
			work: to(t.work),
			links: t.links.map((l) => (l.elapsed || l.percent ? l : { ...l, lag: to(l.lag) })),
		})),
		assignments: p.assignments.map((a) => ({ ...a, work: to(a.work) })),
	};
}

/** Tasks that were begun or done at other times or with other work than the plan will say. */
function noteActuals(
	items: readonly Item[],
	of: Estimate['of'],
	usual: WorkCalendar,
	notes: Notes,
): void {
	for (const item of items) {
		const { task, name, crew } = item;
		if (!task?.actual || isGroup(item)) continue;
		const all = [usual, ...crew.map((c) => c.person.calendar)];
		const moved = (was: Wall | null, now: Wall): boolean =>
			was !== null && all.some((c) => c.between(Math.min(was, now), Math.max(was, now)) > 0);
		const { start, finish, work } = task.actual;
		const share = task.work && work !== null ? (100 * work) / task.work : null;
		if (
			moved(start, of(item, false)) ||
			moved(finish, of(item, true)) ||
			(share !== null && Math.abs(share - (task.percent ?? 0)) > 1)
		)
			notes.add('actuals', name);
	}
}

/** The first date in the plan: the project's start, or that of a task with an earlier one of its own. */
function firstOf(start: Wall, wishes: ReadonlyMap<Item, Wish>): Wall {
	let first = start;
	for (const { start: wish } of wishes.values()) if (wish?.hard) first = Math.min(first, wish.at);
	return first;
}

export function convertProject(file: MspProject, zone: string | null): Imported {
	const { scale } = calendarsOf(file.calendars, 0)(file.calendarUid) ?? { scale: 1 };
	const p = scaled(file, scale);
	const notes = new Notes();
	const time = zoneOf(zone);
	const tasks = outline(p, notes);
	const { items } = tasks;
	const start = startOf(p, items, notes);

	// Counts from before the earliest date a task may have (wishes.ts).
	const zero = dayOf(start) - 6 * 366;
	const calendar = calendarsOf(p.calendars, zero);
	let usual = calendar(p.calendarUid) ?? usualCalendar(zero);
	if (!usual.isOpen(start)) {
		notes.add('no-working-time', usual.name);
		usual = usualCalendar(zero);
	}
	const people = peopleOf(p, calendar, usual, start, notes);
	const works = workOf(p, tasks, people.byUid, usual, notes);
	const calendars = [...new Set([usual, ...people.all.map((x) => x.calendar)])];
	const grid = gridOf(p, calendars, works, time.most);
	for (const x of people.all) {
		if (x.limit === null) continue;
		if (grid.isOff(x.limit)) notes.once('rounded', x, x.name);
		x.limit = grid.size(x.limit);
	}
	sizesOf(
		items,
		works,
		usual,
		grid,
		notes,
		(item) => tasks.byUid.get(item.task?.uid ?? -1) === item,
	);
	loadsOf(items, usual);
	linksOf(tasks, grid, notes);
	const wishes = wishesOf(p, items, start, grid, notes);
	mendLoops(tasks, wishes, start, notes);
	const first = firstOf(grid.date(start), wishes);
	const head = headDate(first, time, calendars);
	datesOf(tasks, wishes, { start: grid.date(start), first, open: head.at }, usual, notes);

	const { last, of } = shorten(items, () => estimate(items, first, usual), first, notes);
	noteActuals(items, of, usual, notes);
	// The file's own finish may be a mistake, and each year makes the schedule slower.
	const latest = last + (last - first) + 365 * DAY;
	const ends: Wall[] = [last, Math.min(p.finish ?? first, latest)];
	for (const item of items)
		for (const key of ['maxstart', 'minend', 'maxend'] as const) {
			const at = item[key];
			if (at === null) continue;
			if (at >= first) ends.push(at);
			else {
				item[key] = null;
				notes.add('date-range', item.name);
			}
		}
	const years = Math.min(MAX_YEARS, yearsFor(first, last, ends));
	const [from, to] = [dayOf(first), dayOf(first) + years * 366];

	const off = timeOff(people.all, usual, from, to, notes);
	const chain = (c: WorkCalendar): WorkCalendar[] => (c.base ? [c, ...chain(c.base)] : [c]);
	for (const c of new Set(calendars.flatMap(chain))) {
		if (c.rounded) notes.once('rounded', c, c.name);
		for (const e of c.cut) notes.add('changed-hours', labelOf(c.name, e));
	}
	for (const c of p.calendars)
		if (c.workWeeks) notes.add('work-weeks', clean(c.name) || WORDS.calendar);
	if (p.lostExceptions > 0) notes.count('too-many-exceptions', p.lostExceptions);
	noteRest(p, items, notes);

	const status = p.status === null ? null : grid.date(p.status);
	const now =
		status !== null && status >= first && status <= first + years * 365 * DAY ? status : null;
	if (status !== null && now === null) notes.add('date-range', 'StatusDate');
	const perDay = Number((perDayOf(p.minutesPerDay) * scale).toFixed(3));
	const name = clean(p.title) || WORDS.plan;
	const texts: Texts = {
		perDay,
		week: usual.week,
		off: off.of,
		costs: costsOf(p, items, people.all, notes),
		begun: (i) => now !== null && !isGroup(i) && (i.task?.start ?? now) < now,
	};
	const parts = [
		projectText({
			id: planId(name),
			name,
			start: head.text,
			years,
			timezone: time.name,
			currency: clean(p.currency),
			step: grid.step,
			now,
			perDay,
			week: usual.week,
		}),
		texts.costs ? accountsText : [],
		holidayText(off.holidays),
		off.shifts.flatMap((s) => shiftText(s, usual.week)),
		people.all.flatMap((x) => personText(x, texts)),
		taskText(tasks.roots, texts),
	];
	const text = parts.flatMap((lines) => (lines.length === 0 ? [] : [`${lines.join('\n')}\n`]));
	const files = new Map([[ENTRY, text.join('\n')]]);
	const baselines = baselinesText(tasks, ENTRY, p.saved ?? start, time.epoch, texts.costs !== null);
	if (baselines !== null) files.set(baselinesPath(ENTRY), baselines);
	return {
		name,
		entry: ENTRY,
		files,
		notes: notes.list(),
		tasks: items.filter((i) => i.task).length,
		people: people.all.length,
		dates: datesIn(items, time.epoch),
	};
}

/** From 1 to 24 hours; 8 hours without a value that makes sense. */
const perDayOf = (m: number | null): number => (m !== null && m >= 60 && m <= DAY ? m : 480);

function datesIn(items: readonly Item[], epoch: (t: Wall) => number): ImportedDates[] {
	const iso = (t: Wall): string => `${new Date(epoch(t) * 60_000).toISOString().slice(0, 16)}Z`;
	return items.flatMap(({ task, path, name, size }) => {
		if (!task || task.start === null || task.finish === null) return [];
		const dates = { task: path, name, start: iso(task.start), end: iso(task.finish) };
		if (size.kind === 'effort') return [{ ...dates, by: 'people' }];
		return [size.kind === 'duration' ? { ...dates, by: 'clock' } : dates];
	});
}
