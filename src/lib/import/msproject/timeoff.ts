// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Who has which time off: the project's calendar as holidays for all, and for each person what theirs says
 * beside it.
 *
 * Many people on one calendar with many exceptions would each have them all in their text: 1 MB in the file
 * became 55 MB. There the calendar is a `shift` with its hours and leaves, and the people have that
 * (`shifts plant`) with only their own leave. Not in usual plans: hours for a while are a shift too, and
 * TaskJuggler takes only one at a time.
 */
import { slugId } from '../../tjp/values/ids';
import { sameHours, type WorkCalendar } from './calendar';
import { daysOff, holidayWork, leavesOf, type Off } from './leaves';
import { Ids, type Person } from './model';
import type { Notes } from './notes';
import type { Hours } from './types';

export interface Shift {
	readonly id: string;
	readonly name: string;
	readonly week: readonly Hours[];
	readonly leaves: readonly Off[];
}

export interface TimeOff {
	readonly holidays: readonly Off[];
	readonly shifts: readonly Shift[];
	readonly of: (p: Person) => { readonly shift: Shift | null; readonly leaves: readonly Off[] };
}

/** Exceptions in the text of all people of a calendar together, from which on they share it. */
const MANY = 2000;

/** The days `from` to `to`. */
export function timeOff(
	people: readonly Person[],
	usual: WorkCalendar,
	from: number,
	to: number,
	notes: Notes,
): TimeOff {
	const holidays = leavesOf(usual, null, () => false, from, to, notes);
	const isHoliday = daysOff(holidays);
	const worksThen = holidayWork(holidays);

	/** A calendar and those it stands on, as far as the project's. */
	const chain = (c: WorkCalendar | null): WorkCalendar[] =>
		c && c !== usual ? [c, ...chain(c.base)] : [];
	const users = new Map<WorkCalendar, number>();
	for (const p of people) for (const c of chain(p.calendar)) users.set(c, (users.get(c) ?? 0) + 1);

	/** Whether `c` is `base` with more time off and nothing else: a shift cannot take less. */
	const isMore = (c: WorkCalendar, base: WorkCalendar): boolean =>
		c.week.every((h, d) => sameHours(h, base.week[d] ?? [])) &&
		chain(c)
			.slice(0, chain(c).indexOf(base))
			.every((x) =>
				x.exceptions.every((e) => {
					if (e.hours.length === 0) return true;
					for (let d = Math.max(from, e.from); d <= Math.min(to, e.to); d++)
						if (base.exceptionOn(d)) return false;
					return true;
				}),
			);
	const ids = new Ids((name) => slugId(name));
	interface Shared extends Shift {
		readonly isOff: (day: number) => boolean;
	}
	const shifts = new Map<WorkCalendar, Shared>();
	const shiftOf = (c: WorkCalendar): Shared => {
		const known = shifts.get(c);
		if (known) return known;
		const leaves = leavesOf(c, usual, isHoliday, from, to, notes);
		const isOff = daysOff(holidays, leaves);
		const made = { id: ids.take(c.name), name: c.name, week: c.week, leaves, isOff };
		shifts.set(c, made);
		return made;
	};

	interface Own {
		readonly shift: Shift | null;
		readonly leaves: readonly Off[];
		/** They work on a holiday. */
		readonly then: boolean;
	}
	const known = new Map<WorkCalendar, Own>();
	const ownOf = (c: WorkCalendar): Own => {
		const base = chain(c).find((b) => {
			const n = users.get(b) ?? 0;
			return n > 1 && n * b.exceptions.length > MANY && isMore(c, b);
		});
		const shift = base ? shiftOf(base) : null;
		const isOff = shift?.isOff ?? isHoliday;
		return {
			shift,
			leaves: c === usual || c === base ? [] : leavesOf(c, base ?? usual, isOff, from, to, notes),
			then: worksThen(c),
		};
	};
	const all = new Map<Person, Own>();
	for (const p of people) {
		const own = known.get(p.calendar) ?? ownOf(p.calendar);
		known.set(p.calendar, own);
		all.set(p, own);
		if (own.then) notes.add('works-on-holiday', p.name);
	}
	return {
		holidays,
		shifts: [...shifts.values()],
		of: (p) => all.get(p) ?? { shift: null, leaves: [] },
	};
}
