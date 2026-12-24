// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The text of the plan, as the edit API writes and edits it: two spaces for a level, the statements of a
 * body in the order of edit/layout.ts, one `depends` with all its links.
 */
import { printLeaves, type Leave } from '../../tjp/values/leave';
import { plainDecimal } from '../../tjp/values/number';
import { printWorkingHours, type Weekday } from '../../tjp/values/workinghours';
import { civilFromDays } from '../../tjp/values/civil';
import { printDate, type TjDate } from '../../tjp/values/date';
import { printTaskRef, refFor } from '../../tjp/values/ids';
import type { Result } from '../../tjp/values/result';
import { sameHours } from './calendar';
import { DAY, dayOf } from './fields';
import { hasRate, money, type CostsOf } from './costs';
import type { Item, Link, Person } from './model';
import type { Off } from './leaves';
import type { Shift, TimeOff } from './timeoff';
import { clean, noteText, printable, quoted } from './text';
import type { Hours, Wall } from './types';

export interface Head {
	readonly id: string;
	readonly name: string;
	/** As written: a date, or a date with time and offset (zone.ts). */
	readonly start: string;
	readonly years: number;
	readonly timezone: string | null;
	readonly currency: string;
	readonly step: number;
	readonly now: Wall | null;
	readonly perDay: number;
	readonly week: readonly Hours[];
}

/** A value the import made itself, so that it prints. */
function sure<T>(r: Result<T>): T {
	if (!r.ok) throw new Error(`import: ${r.error.code}`);
	return r.value;
}

const tjDate = (t: Wall): TjDate => ({
	...civilFromDays(dayOf(t)),
	hour: Math.floor((t - dayOf(t) * DAY) / 60),
	minute: t % 60,
	second: 0,
	zone: null,
});
export const dateText = (t: Wall): string => sure(printDate({ kind: 'date', date: tjDate(t) }));

const DAYS: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const sameWeek = (a: readonly Hours[], b: readonly Hours[]): boolean =>
	a.every((h, d) => sameHours(h, b[d] ?? []));

/** A `workinghours` line for each set of days with the same hours, from Monday on. */
function weekLines(week: readonly Hours[]): string[] {
	const groups: { days: Weekday[]; hours: Hours }[] = [];
	for (const d of [1, 2, 3, 4, 5, 6, 0]) {
		const hours = week[d] ?? [];
		const same = groups.find((g) => sameHours(g.hours, hours));
		if (same) same.days.push(DAYS[d] as Weekday);
		else groups.push({ days: [DAYS[d] as Weekday], hours });
	}
	return groups.map(
		(g) =>
			`workinghours ${sure(printWorkingHours({ days: g.days, hours: g.hours.map(([a, b]) => [a, b]) }))}`,
	);
}

const leaveList = (type: Leave['type'], list: readonly Off[]): string =>
	sure(
		printLeaves(
			list.map(({ name, from, to }) => ({
				type,
				name: name === '' ? null : printable(name),
				interval: {
					start: { kind: 'date', date: tjDate(from) },
					end:
						to - from === DAY && from % DAY === 0
							? null
							: { kind: 'date', date: { kind: 'date', date: tjDate(to) } },
				},
			})),
		),
	);

/** A statement with its body, if it has one. */
const block = (head: string, body: readonly string[], indent = ''): string[] =>
	body.length === 0
		? [indent + head]
		: [`${indent + head} {`, ...body.map((l) => `${indent}  ${l}`), `${indent}}`];

export function projectText(h: Head): string[] {
	return block(`project ${h.id} ${quoted(h.name)} ${h.start} +${h.years}y`, [
		...(h.timezone === null ? [] : [`timezone ${quoted(h.timezone)}`]),
		...(h.currency === '' ? [] : [`currency ${quoted(h.currency)}`]),
		...(h.step === 60 ? [] : [`timingresolution ${h.step}min`]),
		...(h.now === null ? [] : [`now ${dateText(h.now)}`]),
		...(h.perDay === 480
			? []
			: [`dailyworkinghours ${plainDecimal(Number((h.perDay / 60).toFixed(4)))}`]),
		...weekLines(h.week),
	]);
}

export const holidayText = (list: readonly Off[]): string[] =>
	list.map((l) => `leaves ${leaveList('holiday', [l])}`);

/** `4h`, `7.5h`, `50min`: hours in quarters, else minutes. */
export const hoursText = (minutes: number): string =>
	minutes % 15 === 0 && minutes >= 60 ? `${plainDecimal(minutes / 60)}h` : `${minutes}min`;

export interface Texts {
	/** Minutes per day of the plan, for `5d` in work and working time. */
	readonly perDay: number;
	/** The rate and working time a person has beside those of the plan. */
	readonly week: readonly Hours[];
	readonly off: TimeOff['of'];
	/** What a task says about costs; null when the file has none, and the plan is one without. */
	readonly costs: CostsOf | null;
	/** Whether `complete 0` has to be said, as the plan's date is after the task's start. */
	readonly begun: (i: Item) => boolean;
}

export const shiftText = (s: Shift, week: readonly Hours[]): string[] =>
	block(`shift ${s.id} ${quoted(s.name)}`, [
		...(sameWeek(s.week, week) ? [] : weekLines(s.week)),
		...(s.leaves.length === 0 ? [] : [`leaves ${leaveList('holiday', s.leaves)}`]),
	]);

export function personText(p: Person, t: Texts): string[] {
	const { from } = p;
	const { shift, leaves } = t.off(p);
	return block(`resource ${p.id} ${quoted(p.name)}`, [
		...(from.email === '' ? [] : [`email ${quoted(clean(from.email))}`]),
		...(p.efficiency === 1 ? [] : [`efficiency ${plainDecimal(p.efficiency)}`]),
		...(hasRate(p) ? [`rate ${money(((from.rate ?? 0) * t.perDay) / 60, 4)}`] : []),
		...(shift || sameWeek(p.calendar.week, t.week) ? [] : weekLines(p.calendar.week)),
		...(shift ? [`shifts ${shift.id}`] : []),
		...(p.limit === null ? [] : [`limits { dailymax ${hoursText(p.limit)} }`]),
		...(leaves.length === 0 ? [] : [`leaves ${leaveList('annual', leaves)}`]),
	]);
}

function linkText(l: Link, item: Item, perDay: number): string {
	const other = l.back ? l.to : l.from;
	const ref = sure(printTaskRef(refFor(item.path, other.path)));
	const options = [
		...(l.type === 'ss' ? ['onstart'] : []),
		...(l.gap === 0
			? []
			: [l.elapsed ? `gapduration ${long(l.gap, DAY)}` : `gaplength ${long(l.gap, perDay)}`]),
	];
	return options.length === 0 ? ref : `${ref} { ${options.join(' ')} }`;
}

/** `3d`, `4h` or `90min`. */
const long = (minutes: number, day: number): string =>
	minutes % day === 0 ? `${minutes / day}d` : hoursText(minutes);

function taskBody(item: Item, t: Texts): string[] {
	const { task, size } = item;
	const out: string[] = [...(t.costs?.(item) ?? [])];
	const note = noteText(task?.notes ?? '');
	if (note !== null) out.push(`note ${note}`);
	if (task && size.kind !== 'group') {
		const priority = Math.round(Math.min(1000, Math.max(0, task.priority ?? 500)));
		if (priority !== 500) out.push(`priority ${priority}`);
	}
	for (const key of ['start', 'end', 'maxstart', 'minend', 'maxend'] as const) {
		const at = item[key];
		if (at !== null) out.push(`${key} ${dateText(at)}`);
	}
	if (size.kind === 'milestone') out.push('milestone');
	else if (size.kind !== 'group')
		out.push(`${size.kind} ${long(size.minutes, size.kind === 'duration' ? DAY : t.perDay)}`);
	const depends = item.links.filter((l) => !l.back);
	if (depends.length > 0)
		out.push(`depends ${depends.map((l) => linkText(l, item, t.perDay)).join(', ')}`);
	if (item.ahead.length > 0)
		out.push(`precedes ${item.ahead.map((l) => linkText(l, item, t.perDay)).join(', ')}`);
	if (item.crew.length > 0) out.push(`allocate ${item.crew.map((c) => c.person.id).join(', ')}`);
	const limits = item.crew.flatMap((c) => {
		if (c.limit === null) return [];
		const max = `dailymax ${hoursText(c.limit)}`;
		return [item.crew.length === 1 ? max : `${max} { resources ${c.person.id} }`];
	});
	if (limits.length === 1) out.push(`limits { ${limits[0]} }`);
	else if (limits.length > 1) out.push(...block('limits', limits));
	if (task && size.kind !== 'group') {
		const percent = Math.round(Math.min(100, Math.max(0, task.percent ?? 0)));
		if (percent > 0 || t.begun(item)) out.push(`complete ${percent}`);
	}
	return out;
}

/** The tasks with their groups. A note may have lines of its own, which keep their place. */
export function taskText(roots: readonly Item[], t: Texts): string[] {
	const out: string[] = [];
	const open: { items: readonly Item[]; next: number }[] = [{ items: withBefore(roots), next: 0 }];
	while (open.length > 0) {
		const top = open[open.length - 1] as { items: readonly Item[]; next: number };
		const indent = '  '.repeat(open.length - 1);
		const item = top.items[top.next++];
		if (!item) {
			open.pop();
			if (open.length > 0) out.push(`${'  '.repeat(open.length - 1)}}`);
			continue;
		}
		const lines = block(`task ${item.id} ${quoted(item.name)}`, taskBody(item, t), indent);
		if (item.kids.length > 0) {
			if (lines.length === 1) lines[0] += ' {';
			else lines.pop();
			open.push({ items: withBefore(item.kids), next: 0 });
		}
		for (const l of lines) out.push(l);
	}
	return out;
}
const withBefore = (items: readonly Item[]): Item[] => items.flatMap((i) => [...i.before, i]);
