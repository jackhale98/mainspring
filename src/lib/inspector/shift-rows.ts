// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A person's shifts in their details (phase-5.md release 6): the shifts they are on with their first
 * and last day, their groups' among them, and the edits that add one, remove one and declare a new
 * one. TaskJuggler's end is exclusive; the details say the last day. Lazy (the details' depth chunk):
 * importing this module registers `addShift`, `assignShift` and `removeShift`.
 */
import { dateText } from './rows';
import type { Edit } from './edit';
import { pairsOf, type WeekReading } from '../resources/hours';
import { detailStrings as D } from '../strings-details';
import { shiftStrings as T } from '../strings-resources';
import '../tjp/edit/shifts';
import { assignedShifts, shiftsOf, type AssignedShift } from '../tjp/edit/shifts-read';
import type { SourceRange, SymbolIndex } from '../tjp/index';
import { dateFromEpoch, isId, printDate, WEEKDAYS, type Weekday } from '../tjp/values';
import type { WorkspaceSnapshot } from '../workspace/workspace';

interface Read {
	readonly ws: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}

export interface ShiftItem {
	readonly key: string;
	readonly name: string;
	/** "Mar 9, 2026 – Mar 13, 2026"; "Whole project" where the plan writes no dates. */
	readonly dates: string;
	/** The group or scenario it is written for, which is where it is changed. */
	readonly from: string | null;
	/** What `removeShift` takes; null where it is not theirs to remove. */
	readonly remove: {
		readonly shift: string;
		readonly start: string;
		readonly end: string;
	} | null;
}

export interface ShiftFacts {
	readonly resource: string;
	readonly who: string;
	readonly items: readonly ShiftItem[];
	/** The plan's shifts, to pick from. */
	readonly shifts: readonly { readonly id: string; readonly name: string }[];
	/** Where a macro writes them: nothing can be read. */
	readonly textOnly: SourceRange | null;
	/** The row's value; empty when the plan says nothing. */
	readonly summary: string;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** An instant where `at` is read: as TaskJuggler writes it, and its day. */
function dateAt(index: SymbolIndex, epoch: number, at: SourceRange) {
	const d = Number.isFinite(epoch) ? dateFromEpoch(epoch, index.contextAt(at.file, at.from)) : null;
	const written = d && printDate({ kind: 'date', date: d });
	return d && written?.ok
		? { written: written.value, day: `${d.year}-${two(d.month)}-${two(d.day)}` }
		: null;
}

/** The group above whose statement an inherited assignment is. */
function groupOf(read: Read, resource: string, a: AssignedShift): string | null {
	for (let p = read.index.resources.get(resource)?.parent ?? null; p !== null;) {
		const theirs = assignedShifts(read, p);
		const same = theirs?.some(
			(x) => !x.inherited && x.at.file === a.at.file && x.at.from === a.at.from,
		);
		if (same) return read.index.resources.get(p)?.name ?? p;
		p = read.index.resources.get(p)?.parent ?? null;
	}
	return null;
}

function item(read: Read, resource: string, a: AssignedShift, name: string): ShiftItem {
	const top = read.index.scenarios[0]?.id;
	const other = a.scenario !== null && a.scenario !== top ? a.scenario : null;
	const start = dateAt(read.index, a.start, a.at);
	const end = dateAt(read.index, a.end, a.at);
	// The end is exclusive: the last day is the one of the second before it.
	const last = dateAt(read.index, a.end - 1, a.at);
	const from = a.inherited ? groupOf(read, resource, a) : other;
	return {
		key: `${a.at.file}:${a.at.from}`,
		name,
		dates: start && last ? D.range(dateText(start.day), dateText(last.day)) : T.wholeProject,
		from,
		remove:
			from === null && !a.inherited && start && end
				? { shift: a.shift, start: start.written, end: end.written }
				: null,
	};
}

export function shiftFacts(read: Read, resource: string): ShiftFacts | null {
	const sym = read.index.resources.get(resource);
	if (!sym) return null;
	const shifts = shiftsOf(read).map((s) => ({ id: s.id, name: s.name ?? s.id }));
	const names = new Map(shifts.map((s) => [s.id, s.name]));
	const list = assignedShifts(read, resource);
	const items = (list ?? []).map((a) => item(read, resource, a, names.get(a.shift) ?? a.shift));
	return {
		resource,
		who: sym.name ?? resource,
		items,
		shifts,
		textOnly: list === null ? sym.decl.header : null,
		// The names only: the days are under the row, and would not fit beside its name.
		summary: list === null ? T.written : [...new Set(items.map((i) => i.name))].join(', '),
	};
}

const label = (text: string) => ({ text, approx: false });

/** The day after `yyyy-mm-dd`. */
const after = (day: string): string =>
	new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Puts a person on a shift from a first to a last day; `order` when the last is before the first. */
export function assignEdit(
	f: ShiftFacts,
	shift: string,
	first: string,
	last: string,
): Edit | 'order' {
	const [start, end] = [first.slice(0, 10), last.slice(0, 10)];
	if (end < start) return 'order';
	const name = f.shifts.find((s) => s.id === shift)?.name ?? shift;
	return {
		intent: {
			type: 'assignShift',
			resource: f.resource,
			shift,
			start,
			end: after(end),
		},
		label: label(T.added(f.who, name)),
	};
}

export function removeEdit(f: ShiftFacts, i: ShiftItem): Edit | null {
	return i.remove
		? {
				intent: { type: 'removeShift', resource: f.resource, ...i.remove },
				label: label(T.removed(f.who, i.name)),
			}
		: null;
}

/** An id from a name: letters, digits and `_`, not one that is taken. */
function idFor(name: string, taken: ReadonlySet<string>): string {
	const plain = name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, '_')
		.replace(/^_+|_+$/g, '');
	const base = isId(plain) ? plain : plain === '' ? 'shift' : `shift_${plain}`;
	let id = base;
	for (let n = 2; taken.has(id); n++) id = `${base}${n}`;
	return id;
}

/** The hours a new shift starts from: Monday to Friday, 9 to 17. */
export const newWeek = (): Extract<WeekReading, { kind: 'week' }> => ({
	kind: 'week',
	own: true,
	days: WEEKDAYS.map((day) => ({
		day,
		ranges: day === 'sat' || day === 'sun' ? [] : [[540, 1020] as const],
	})),
});

/** Declares a shift with these hours, and the id it gets. */
export function newShiftEdit(
	f: ShiftFacts,
	name: string,
	days: readonly { day: Weekday; ranges: ReadonlyArray<readonly [number, number]> }[],
): { readonly edit: Edit; readonly id: string } {
	const id = idFor(name, new Set(f.shifts.map((s) => s.id)));
	return {
		id,
		edit: {
			intent: {
				type: 'addShift',
				id,
				name: name.trim(),
				hours: days.map((d) => [d.day, pairsOf(d.ranges)]),
			},
			label: label(T.declared(name.trim())),
		},
	};
}
