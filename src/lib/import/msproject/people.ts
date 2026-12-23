// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The people of the plan and who works on what.
 *
 * - `MaxUnits` over 100 % is a team: its `efficiency`. Under 100 %, a person has a daily limit, a part of
 *   their usual day. TaskJuggler's limits count time, not effort.
 * - `Units` of an assignment is the part of the day they give to the task, for a team of what the team can
 *   do. TaskJuggler gives nobody more than their day, so more than that is a note.
 * - Material and costs have no time to give; they and what they are assigned to are notes. So are the
 *   people of a group: TaskJuggler would assign them to every task in it.
 */
import { slugId } from '../../tjp/values/ids';
import type { WorkCalendar } from './calendar';
import { dayOf } from './fields';
import { Ids, isGroup, type Crew, type Person } from './model';
import type { Notes } from './notes';
import type { Outline } from './outline';
import { clean } from './text';
import type { MspAssignment, MspProject, Wall } from './types';
import { WORDS } from './words';

/** Who is on a task, and their work together in minutes. */
export interface Work {
	readonly crew: Crew[];
	readonly minutes: number;
	/** The work of each. */
	readonly by: ReadonlyMap<Person, number>;
}

/** Shares are written with a few digits; 99.9 % is all of it. */
const WHOLE = 0.995;
const MAX_EFFICIENCY = 1000;

export function peopleOf(
	p: MspProject,
	calendar: (uid: number | null) => WorkCalendar | null,
	usual: WorkCalendar,
	start: Wall,
	notes: Notes,
): { all: Person[]; byUid: Map<number, Person | string> } {
	const all: Person[] = [];
	const byUid = new Map<number, Person | string>();
	const used = new Set(p.assignments.map((a) => a.resourceUid));
	const ids = new Ids((name) => slugId(name));
	const minutes = usual.perDay;
	for (const r of p.resources) {
		const name = clean(r.name);
		// Blank rows, and the row Project writes for tasks without anyone, have no name.
		if (r.isNull || (name === '' && !(r.uid !== null && r.uid > 0 && used.has(r.uid)))) continue;
		const shown = name || WORDS.person(r.id);
		if (r.kind !== 'work') {
			notes.add(r.kind === 'cost' ? 'cost-resource' : 'material', shown);
			if (r.uid !== null && !byUid.has(r.uid)) byUid.set(r.uid, shown);
			continue;
		}
		if (name === '') notes.add('unnamed', shown);
		let own = calendar(r.calendarUid) ?? usual;
		if (!own.isOpen(start)) {
			notes.once('person-never-works', r, shown);
			own = usual;
		}
		if (r.from !== null && r.from > start) {
			// Not there from the start: time off until then.
			const until = own.closedUntil(dayOf(r.from), WORDS.notYet);
			if (until.isOpen(start)) own = until;
			else notes.once('availability', r, shown);
		}
		if (r.maxUnits === 0) notes.once('person-never-works', r, shown);
		const max = r.maxUnits !== null && r.maxUnits > 0 ? r.maxUnits : 1;
		const perDay = own.perDay || minutes;
		const person: Person = {
			from: r,
			id: ids.take(shown),
			name: shown,
			calendar: own,
			efficiency: max > 1 ? Math.min(Number(max.toFixed(2)), MAX_EFFICIENCY) : 1,
			perDay,
			limit: max < WHOLE ? max * perDay : null,
			load: 0,
		};
		all.push(person);
		for (const kind of r.extras) notes.once(kind, r, shown);
		if (r.uid === null) continue;
		if (byUid.has(r.uid)) notes.add('duplicate-uid', shown);
		else byUid.set(r.uid, person);
	}
	return { all, byUid };
}

/** The work of each task that has people, by the task's id in the file. */
export function workOf(
	p: MspProject,
	tasks: Outline,
	people: ReadonlyMap<number, Person | string>,
	usual: WorkCalendar,
	notes: Notes,
): ReadonlyMap<number, Work> {
	const byTask = new Map<number, MspAssignment[]>();
	/** An assignment to a task that is not in the file goes by its person. */
	const noTask = ({ resourceUid }: MspAssignment): void => {
		if (resourceUid === null) return;
		const who = people.get(resourceUid);
		const name = typeof who === 'string' ? who : who?.name;
		notes.add('assignment-lost', name ?? WORDS.person(resourceUid));
	};
	for (const a of p.assignments) {
		if (a.taskUid === null) {
			noTask(a);
			continue;
		}
		const list = byTask.get(a.taskUid);
		if (list) list.push(a);
		else byTask.set(a.taskUid, [a]);
	}
	const out = new Map<number, Work>();
	for (const [uid, list] of byTask) {
		const item = tasks.byUid.get(uid);
		if (!item) {
			// Those of a task that is not in the plan went with it, and its note says so.
			if (!tasks.gone.has(uid)) list.forEach(noTask);
			continue;
		}
		const name = item.name;
		if (list.some((a) => a.gaps.some(([from, to]) => usual.between(from, to) > 0)))
			notes.add('split', name);
		const units = new Map<Person, number>();
		const by = new Map<Person, number>();
		let minutes = 0;
		for (const a of list) {
			if (a.resourceUid === null) continue;
			const who = people.get(a.resourceUid);
			if (!who) {
				// Project gives a task without anyone an assignment to nobody.
				if (a.resourceUid !== 0) notes.add('assignment-lost', name);
				continue;
			}
			if (typeof who === 'string') {
				notes.add('material-use', `${name}: ${who}`);
				continue;
			}
			if (a.notes) notes.add('assignment-notes', `${name}: ${who.name}`);
			if (isGroup(item)) {
				notes.add('group-people', `${name}: ${who.name}`);
				continue;
			}
			const share = a.units ?? 1;
			if (share <= 0) {
				notes.add('no-units', `${name}: ${who.name}`);
				continue;
			}
			units.set(who, (units.get(who) ?? 0) + share);
			by.set(who, (by.get(who) ?? 0) + (a.work ?? 0));
			minutes += a.work ?? 0;
			if (a.overtime) notes.add('overtime', `${name}: ${who.name}`);
			if (a.contour) notes.add('contour', `${name}: ${who.name}`);
			if (a.delay) notes.add('assignment-delay', `${name}: ${who.name}`);
		}
		if (units.size === 0) continue;
		const crew = [...units].map(([person, sum]): Crew => {
			// What they have at all: a team more than one, a part-timer less.
			const own = person.limit === null ? 1 : person.limit / person.perDay;
			if (sum > own * person.efficiency * 1.005) notes.add('over-units', `${name}: ${person.name}`);
			const share = Math.min(1, sum / person.efficiency);
			return { person, share, limit: share < own * WHOLE ? share * person.perDay : null };
		});
		out.set(uid, { crew, minutes, by });
	}
	return out;
}
