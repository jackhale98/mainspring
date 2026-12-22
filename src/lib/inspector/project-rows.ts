// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The rows of the project settings in the sheet of a phone or a tablet (phase-4.md 47), as a task's
 * (rows.ts): each setting's value in a few words. The first five always show; the others show when
 * the plan sets them and are offered by "Add a setting" otherwise, so no setting is left out.
 */
import type { MoveKind } from '../gantt/intents';
import type { WeekReading } from '../resources/hours';
import { projectSheetStrings as P } from '../strings-project-sheet';
import { detailStrings as D } from '../strings-details';
import { hoursStrings as H } from '../strings-resources';
import type { FieldState } from './field';
import type { ProjectDetails } from './project';
import { dateText, type RowFact } from './rows';

export const PROJECT_MAIN = ['dates', 'now', 'hours', 'daily', 'move'] as const;
export const PROJECT_OTHER = ['timezone', 'week', 'timeformat', 'currency'] as const;
export type ProjectRow = (typeof PROJECT_MAIN)[number] | (typeof PROJECT_OTHER)[number];

export interface ProjectRowInput {
	readonly d: ProjectDetails;
	/** The plan's own week; null while there is no index. */
	readonly week: WeekReading | null;
	/** What moving a task writes: the answer kept in this browser, or null to ask. */
	readonly move: MoveKind | null;
}

type Value = Pick<RowFact, 'value' | 'unset'>;
const said = (value: string): Value => ({ value, unset: false });
const none = (value: string): Value => ({ value, unset: true });
const field = (f: FieldState, unset: string, show: (t: string) => string = (t) => t): Value =>
	f.kind === 'unset' ? none(unset) : said(f.kind === 'text-only' ? D.text : show(f.text));

function dates({ start, end }: ProjectDetails): Value {
	if (start === null || end === null) return said(D.text);
	// A length reads as one: "Mar 2, 2026, 17w".
	return said(
		end.startsWith('+')
			? `${dateText(start)}, ${end.slice(1)}`
			: D.range(dateText(start), dateText(end)),
	);
}

/** The days worked: "Mon – Fri" for days in a row, else each of them. */
function hours(week: WeekReading | null): Value {
	if (week === null) return none(D.notSet);
	if (week.kind === 'text-only') return said(D.text);
	const on = week.days.flatMap((d, i) => (d.ranges.length > 0 ? [i] : []));
	const name = (i: number): string => H.short[week.days[i]!.day];
	const [first, last] = [on[0], on.at(-1)];
	const text =
		first === undefined || last === undefined
			? D.noDays
			: on.length > 2 && last - first === on.length - 1
				? D.range(name(first), name(last))
				: on.map(name).join(', ');
	return { value: text, unset: !week.own };
}

function valueOf(key: ProjectRow, { d, week, move }: ProjectRowInput): Value {
	switch (key) {
		case 'dates':
			return dates(d);
		case 'now':
			return field(d.now, P.today, dateText);
		case 'hours':
			return hours(week);
		case 'daily':
			return field(d.dailyHours, P.hours('8'), P.hours);
		case 'move':
			return move === null ? none(P.move.short.ask) : said(P.move.short[move]);
		case 'timezone':
			return field(d.timezone, D.notSet);
		case 'week':
			return d.weekStartsMonday ? none(H.day.mon) : said(H.day.sun);
		case 'timeformat':
			return field(d.timeformat, D.notSet);
		case 'currency':
			return field(d.currency, D.notSet);
	}
}

export function projectRows(x: ProjectRowInput): {
	readonly main: readonly RowFact<ProjectRow>[];
	readonly other: readonly RowFact<ProjectRow>[];
} {
	const row = (key: ProjectRow): RowFact<ProjectRow> => ({
		key,
		label: P.row[key],
		...valueOf(key, x),
	});
	return { main: PROJECT_MAIN.map(row), other: PROJECT_OTHER.map(row) };
}
