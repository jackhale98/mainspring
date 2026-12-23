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
import { calendarsOf, usualCalendar, type WorkCalendar } from './calendar';
import { datesOf } from './dates';
import { DAY, dayOf } from './fields';
import { lastEnd, MAX_YEARS, yearsFor } from './frame';
import { holidayWork, leavesOf, type Off } from './leaves';
import { linksOf, noteLink } from './links';
import { isGroup, type Item, type Person } from './model';
import { Notes } from './notes';
import { outline } from './outline';
import { peopleOf, workOf } from './people';
import { holidayText, personText, projectText, taskText, type Texts } from './print';
import { gridOf, loadsOf, sizesOf } from './size';
import { clean } from './text';
import type { Imported, ImportedDates, MspProject, Wall } from './types';
import { startOf, wishesOf, type Wish } from './wishes';
import { WORDS } from './words';
import { headDate, zoneOf } from './zone';

const ENTRY: WorkspacePath = 'plan.tjp';

/** The things of the file no part of the plan has a place for. */
function noteRest(p: MspProject, items: readonly Item[], notes: Notes): void {
	const fields = new Map<number, number>();
	const count = (ids: readonly number[]): void =>
		ids.forEach((id) => fields.set(id, (fields.get(id) ?? 0) + 1));
	for (const { task, name } of items) {
		if (!task) continue;
		task.extras.forEach((kind) => notes.add(kind, name));
		if (task.subproject) notes.add('subproject', name);
		if (task.calendarUid !== null) notes.add('task-calendar', name);
		count(task.fields);
	}
	p.resources.forEach((r) => count(r.fields));
	p.assignments.forEach((a) => count(a.fields));
	for (const [id, n] of [...fields].sort((a, b) => a[0] - b[0]))
		notes.add('custom-field', p.fieldNames.get(id) ?? '', n);
	if (p.notes) notes.add('project-notes');
	if (p.fromFinish) notes.add('scheduled-from-finish');
}

/**
 * Takes the longest tasks and lags out of a plan that would not end in `MAX_YEARS`, a quarter of those left
 * at a time, until it does. Only a broken file has such.
 */
function shorten(items: readonly Item[], end: () => Wall | null, first: Wall, notes: Notes): Wall {
	for (;;) {
		const last = end();
		if (last !== null && yearsFor(first, last, []) <= MAX_YEARS) return last;
		const parts: { minutes: number; cut: () => void }[] = [];
		for (const item of items) {
			const { size } = item;
			if ('minutes' in size)
				parts.push({
					minutes: size.minutes * (size.kind === 'duration' ? 1 : 4),
					cut: () => {
						[item.size, item.crew] = [{ kind: 'milestone' }, []];
						notes.add('too-long', item.name);
						for (const x of items) for (const l of x.links) if (l.from === item) l.type = 'fs';
					},
				});
			for (const l of item.links)
				if (l.gap > 0)
					parts.push({
						minutes: l.gap * (l.elapsed ? 1 : 4),
						cut: () => {
							l.gap = 0;
							noteLink(notes, 'long-lag', l);
						},
					});
		}
		if (parts.length === 0) return last ?? first;
		parts.sort((a, b) => b.minutes - a.minutes);
		for (const x of parts.slice(0, Math.ceil(parts.length / 4))) x.cut();
	}
}

/** The first date in the plan: the project's start, or that of a task with an earlier one of its own. */
function firstOf(start: Wall, wishes: ReadonlyMap<Item, Wish>): Wall {
	let first = start;
	for (const { start: wish } of wishes.values()) if (wish?.hard) first = Math.min(first, wish.at);
	return first;
}

export function convertProject(p: MspProject, zone: string | null): Imported {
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
	for (const x of people.all) if (x.limit !== null) x.limit = grid.size(x.limit);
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
	const first = firstOf(grid.date(start), wishes);
	datesOf(tasks, wishes, { start: grid.date(start), first }, usual, notes);

	const last = shorten(items, () => lastEnd(items, first, usual), first, notes);
	const ends: Wall[] = [last, p.finish ?? first];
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

	const holidays = leavesOf(usual, null, from, to, notes);
	const worksThen = holidayWork(holidays);
	const own = new Map<WorkCalendar, { off: Off[]; then: boolean }>();
	const leaves = (x: Person): Off[] => {
		let o = own.get(x.calendar);
		if (!o) {
			o = { off: leavesOf(x.calendar, usual, from, to, notes), then: worksThen(x.calendar) };
			own.set(x.calendar, o);
		}
		if (o.then) notes.add('works-on-holiday', x.name);
		return x.calendar === usual ? [] : o.off;
	};
	for (const c of p.calendars) if (c.workWeeks) notes.add('work-weeks', c.name);
	if (p.lostExceptions > 0) notes.add('too-many-exceptions', '', p.lostExceptions);
	noteRest(p, items, notes);

	const status = p.status === null ? null : grid.date(p.status);
	const now =
		status !== null && status >= first && status <= first + years * 365 * DAY ? status : null;
	if (status !== null && now === null) notes.add('date-range', 'StatusDate');
	const perDay = perDayOf(p.minutesPerDay);
	const name = clean(p.title) || WORDS.plan;
	const texts: Texts = {
		perDay,
		week: usual.week,
		leaves,
		begun: (i) => now !== null && !isGroup(i) && (i.task?.start ?? now) < now,
	};
	const parts = [
		projectText({
			id: planId(name),
			name,
			start: headDate(first, time, calendars),
			years,
			timezone: time.name,
			currency: clean(p.currency),
			step: grid.step,
			now,
			perDay,
			week: usual.week,
		}),
		holidayText(holidays),
		people.all.flatMap((x) => personText(x, texts)),
		taskText(tasks.roots, texts),
	];
	const text = parts.flatMap((lines) => (lines.length === 0 ? [] : [`${lines.join('\n')}\n`]));
	const files = new Map([[ENTRY, text.join('\n')]]);
	const baselines = baselinesText(tasks, ENTRY, p.saved ?? start, time.epoch);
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

/** Whole quarters of an hour from 1 to 24 hours; 8 hours without a value that makes sense. */
const perDayOf = (m: number | null): number =>
	m !== null && m >= 60 && m <= DAY ? Math.round(m / 15) * 15 : 480;

function datesIn(items: readonly Item[], epoch: (t: Wall) => number): ImportedDates[] {
	const iso = (t: Wall): string => `${new Date(epoch(t) * 60_000).toISOString().slice(0, 16)}Z`;
	return items.flatMap(({ task, path, name }) =>
		task && task.start !== null && task.finish !== null
			? [{ task: path, name, start: iso(task.start), end: iso(task.finish) }]
			: [],
	);
}
