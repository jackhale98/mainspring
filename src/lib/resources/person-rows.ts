// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The folded rows of a person's details (phase-5.md release 5c): what each says of itself while it
 * is closed, the same in the side panel (named sections) and in a sheet (short rows). Their group
 * and efficiency are fields above these rows, and their tasks a list above those.
 */
import type { FieldState } from '../inspector/field';
import type { ExtraRow, RowFact } from '../inspector/rows';
import { detailStrings as D } from '../strings-details';
import { hoursStrings as H, resourceStrings as R } from '../strings-resources';
import type { WeekReading } from './hours';
import type { PersonDetails } from './person';

export const PERSON_ROWS = ['hours', 'leaves', 'contact', 'managers', 'text'] as const;
export type PersonRow = (typeof PERSON_ROWS)[number] | ExtraRow;

export interface PersonRowInput {
	readonly d: PersonDetails;
	/** The week they work; null while there is no index. */
	readonly week: WeekReading | null;
	/** How many leaves the text gives them. */
	readonly leaves: number;
	/** A person's name by id. */
	readonly nameOf: (id: string) => string;
	/** Their name on GitHub; null without one, undefined where it has no place. */
	readonly login?: string | null;
}

type Value = Pick<RowFact, 'value' | 'unset'>;
const said = (value: string): Value => ({ value, unset: false });
const none = (value: string): Value => ({ value, unset: true });

/** "Mon, Tue, Wed" of the days with hours, or where the hours come from when they write none. */
function hours(week: WeekReading | null, group: string | null): Value {
	if (week === null) return none(D.notSet);
	if (week.kind === 'text-only') return said(D.text);
	if (!week.own) return none(group === null ? D.asProject : D.asGroup(group));
	const days = week.days.filter((d) => d.ranges.length > 0).map((d) => H.short[d.day]);
	return said(days.length === 0 ? D.noDays : days.join(', '));
}

function managers({ d, nameOf }: PersonRowInput): Value {
	if (d.managers.textOnly) return said(D.text);
	const ids = [...d.managers.inherited, ...d.managers.own];
	return ids.length === 0 ? none(D.nobody) : said(ids.map(nameOf).join(', '));
}

/** Which of rate, e-mail and GitHub name the plan gives. */
function contact({ d, login }: PersonRowInput): Value {
	const has = (f: FieldState, label: string): string | null => (f.kind === 'unset' ? null : label);
	const set = [
		has(d.rate, R.details.field.rate),
		has(d.email, R.details.field.email),
		login ? D.login : null,
	].filter((x) => x !== null);
	return set.length === 0 ? none(D.noLeaves) : said(set.join(', '));
}

type Own = (typeof PERSON_ROWS)[number];

const LABEL: Record<Own, string> = {
	hours: R.details.section.hours,
	leaves: R.details.section.leaves,
	contact: D.contact,
	managers: R.details.field.managers,
	text: D.idAndText,
};

/** The rows, without the working hours while there is no index to read them from. */
export function personRows(x: PersonRowInput): RowFact<PersonRow>[] {
	const value: Record<Own, () => Value> = {
		hours: () => hours(x.week, x.d.group?.name ?? null),
		leaves: () => (x.leaves === 0 ? none(D.noLeaves) : said(D.leaves(x.leaves))),
		contact: () => contact(x),
		managers: () => managers(x),
		text: () => said(x.d.id),
	};
	return PERSON_ROWS.filter((key) => key !== 'hours' || x.week !== null).map((key) => ({
		key,
		label: LABEL[key],
		...value[key](),
	}));
}
