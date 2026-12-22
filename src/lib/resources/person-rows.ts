// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The rows of a person's short details (phase-4.md 39, T41), as the task's (inspector/rows.ts): each
 * setting's value in a few words. The first five always show; the others show when the plan sets
 * them and are offered by "Add a setting" otherwise, so no setting is left out.
 */
import type { FieldState } from '../inspector/field';
import type { RowFact } from '../inspector/rows';
import { detailStrings as D } from '../strings-details';
import { hoursStrings as H, resourceStrings as R } from '../strings-resources';
import type { WeekReading } from './hours';
import type { PersonDetails } from './person';
import { hoursText } from './rows';

export const PERSON_MAIN = ['group', 'efficiency', 'hours', 'leaves', 'booked'] as const;
export const PERSON_OTHER = ['rate', 'email', 'managers', 'login'] as const;
export type PersonRow = (typeof PERSON_MAIN)[number] | (typeof PERSON_OTHER)[number];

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
const field = (f: FieldState, unset: string): Value =>
	f.kind === 'unset' ? none(unset) : said(f.kind === 'text-only' ? D.text : f.text);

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

function valueOf(key: PersonRow, x: PersonRowInput): Value {
	const { d } = x;
	switch (key) {
		case 'group':
			return d.group ? said(d.group.name) : none(R.details.groupNone);
		case 'efficiency':
			return field(d.efficiency, '1');
		case 'hours':
			return hours(x.week, d.group?.name ?? null);
		case 'leaves':
			return x.leaves === 0 ? none(D.noLeaves) : said(D.leaves(x.leaves));
		case 'booked':
			return d.booked.length === 0
				? none(D.nothing)
				: said(D.booked(hoursText(d.bookedMinutes), d.booked.length));
		case 'rate':
			return field(d.rate, D.notSet);
		case 'email':
			return field(d.email, D.notSet);
		case 'managers':
			return managers(x);
		case 'login':
			return x.login ? said(x.login) : none(D.notSet);
	}
}

const LABEL: Record<PersonRow, string> = {
	...R.details.section,
	group: R.details.field.group,
	efficiency: R.details.field.efficiency,
	rate: R.details.field.rate,
	email: R.details.field.email,
	managers: R.details.field.managers,
	login: D.login,
};

export function personRows(x: PersonRowInput): {
	readonly main: readonly RowFact<PersonRow>[];
	readonly other: readonly RowFact<PersonRow>[];
} {
	const row = (key: PersonRow): RowFact<PersonRow> => ({
		key,
		label: LABEL[key],
		...valueOf(key, x),
	});
	return {
		main: PERSON_MAIN.map(row),
		other: PERSON_OTHER.filter((k) => k !== 'login' || x.login !== undefined).map(row),
	};
}
