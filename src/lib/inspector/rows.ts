// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The rows of the short task details (phase-4.md 39, T34): each setting's value in a few words, and
 * which settings show. The first five are what a person looks for in a task and always show; the
 * others show when the plan says something about them (on the task, or from a parent), and are
 * offered by "Add a setting" otherwise. No setting is left out: every one is a row or an offer.
 */
import { dateParts } from './date-input';
import type { FieldState } from './field';
import type { TaskDetails } from './task';
import { detailStrings as D } from '../strings-details';
import { inspectorStrings as S } from '../strings-inspector';

export const MAIN_ROWS = ['size', 'people', 'schedule', 'complete', 'waitsFor'] as const;
export const OTHER_ROWS = [
	'followedBy',
	'start',
	'end',
	'minstart',
	'maxend',
	'milestone',
	'scheduling',
	'priority',
	'responsible',
	'flags',
	'note',
	'issue',
] as const;

export type MainRow = (typeof MAIN_ROWS)[number];
export type OtherRow = (typeof OTHER_ROWS)[number];
/** A setting of release 6, read in the details' depth chunk (extra-rows.ts). */
export type ExtraRow = 'limits' | 'shifts' | 'placeholder' | `custom:${string}`;
/**
 * `status` is release 9's: its value and editor are the status chunk's (components/status). `cost` and
 * `charge` (the fixed cost or payment) are release 11's, from the costs chunk (components/costs).
 */
export type RowKey = MainRow | OtherRow | ExtraRow | 'status' | 'cost' | 'charge';
export const isCustom = (key: string): key is `custom:${string}` => key.startsWith('custom:');
/** A row read here. */
type TaskRow = MainRow | OtherRow;

export interface RowFact<K extends string = RowKey> {
	readonly key: K;
	readonly label: string;
	readonly value: string;
	/** Nothing in the plan says this: the value is the default, or "Not set". */
	readonly unset: boolean;
}

export interface RowInput {
	readonly d: TaskDetails;
	/** The names of the tasks it waits for, and of those that wait for it. */
	readonly waitsFor: readonly string[];
	readonly followedBy: readonly string[];
	/** The first and the last day worked, as text; null while it is not scheduled. */
	readonly dates: { readonly start: string; readonly end: string } | null;
	/** A person's name by id. */
	readonly nameOf: (id: string) => string;
	/** The number of the linked issue; null without one, undefined where issues have no place. */
	readonly issue?: number | null;
}

type Value = Pick<RowFact, 'value' | 'unset'>;
const said = (value: string): Value => ({ value, unset: false });
const none = (value: string): Value => ({ value, unset: true });

function field(f: FieldState, show: (text: string) => string = (t) => t): Value {
	if (f.kind === 'unset') return none(D.notSet);
	return said(f.kind === 'text-only' ? D.text : show(f.text));
}
const names = (list: readonly string[], empty: string): Value =>
	list.length === 0 ? none(empty) : said(list.join(', '));

/** A written date for reading, "Mar 25, 2026, 09:00"; what is not a plain date stays as written. */
export function dateText(written: string): string {
	const p = dateParts(written);
	if (!p || p.date === '') return written;
	const day = new Intl.DateTimeFormat(undefined, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
	}).format(new Date(`${p.date}T00:00:00Z`));
	return p.time === '' ? day : `${day}, ${p.time}`;
}

function sizeValue({ size }: TaskDetails): Value {
	switch (size.kind) {
		case 'own':
			return said(`${S.size[size.attr]} ${size.text ?? ''}`);
		case 'blocked':
			return none(size.why === 'container' ? D.fromSubtasks : D.milestone);
		case 'none':
			return none(D.notSet);
		default:
			return said(D.text);
	}
}

function valueOf(key: TaskRow, i: RowInput): Value {
	const { d } = i;
	switch (key) {
		case 'size':
			return sizeValue(d);
		case 'people':
			return names(
				d.people.map((p) => p.name),
				D.nobody,
			);
		case 'schedule':
			return i.dates ? said(D.range(i.dates.start, i.dates.end)) : none(D.notScheduled);
		case 'complete': {
			if (d.container) return none(D.fromSubtasks);
			return d.complete.kind === 'unset' ? none(D.percent('0')) : field(d.complete, D.percent);
		}
		case 'waitsFor':
			return names(i.waitsFor, D.nothing);
		case 'followedBy':
			return names(i.followedBy, D.nothing);
		case 'start':
		case 'end':
		case 'minstart':
		case 'maxend':
			return field(d[key], dateText);
		case 'milestone':
			return d.milestone ? said(D.yes) : none(D.notSet);
		case 'scheduling':
			return field(d.scheduling, (t) => (t === 'asap' || t === 'alap' ? S.scheduling[t] : t));
		case 'responsible':
			return d.responsible.textOnly
				? said(D.text)
				: names([...d.responsible.own, ...d.responsible.inherited].map(i.nameOf), D.nobody);
		case 'flags':
			return d.flags.textOnly
				? said(D.text)
				: names([...d.flags.own, ...d.flags.inherited], D.nothing);
		case 'issue':
			return i.issue ? said(D.issue(i.issue)) : none(D.notSet);
		default:
			return field(d[key], (t) => t.replace(/\s+/g, ' ').trim());
	}
}

const labelOf = (key: TaskRow): string =>
	key in D.label ? D.label[key as keyof typeof D.label] : S.field[key as keyof typeof S.field];

const fact = (key: TaskRow, i: RowInput): RowFact => ({
	key,
	label: labelOf(key),
	...valueOf(key, i),
});

/** Every row in its order; those of `OTHER_ROWS` that are `unset` are what "Add a setting" offers. */
export const taskRows = (i: RowInput): { main: RowFact[]; other: RowFact[] } => ({
	main: MAIN_ROWS.map((k) => fact(k, i)),
	other: OTHER_ROWS.filter((k) => k !== 'issue' || i.issue !== undefined).map((k) => fact(k, i)),
});
