// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The settings release 6 adds to the details (phase-5.md, T18), as rows like the others: what each
 * says of itself while it is closed. One that the plan does not set is offered by "Add a setting" in
 * a sheet. Lazy (the details' depth chunk).
 */
import { detailStrings as D, fieldStrings as T } from '../strings-details';
import type { PropertyKind, SymbolIndex } from '../tjp/index';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { customFields, type CustomField } from './custom-rows';
import { limitFacts, type LimitFacts } from './limit-rows';
import { shiftFacts, type ShiftFacts } from './shift-rows';
import { placeholderFacts, type PlaceholderFacts } from '../resources/placeholder-edit';
import { placeholderStrings } from '../strings-placeholder';
import { shiftStrings } from '../strings-resources';
import type { ExtraRow, RowFact } from './rows';

export interface Extras {
	/** Whose they are: what was read last is shown only for the same one. */
	readonly id: string;
	readonly limits: LimitFacts;
	readonly custom: readonly CustomField[];
	/** A person's; null for a task. */
	readonly shifts: ShiftFacts | null;
	/** A person's; null for a task and a group. */
	readonly placeholder: PlaceholderFacts | null;
}

/** What the details already have a field for (custom-rows.ts). */
export type Shown = NonNullable<Parameters<typeof customFields>[3]>;

export function extrasOf(
	read: { readonly ws: WorkspaceSnapshot; readonly index: SymbolIndex },
	of: PropertyKind,
	id: string,
	shown: Shown = {},
): Extras | null {
	const limits = limitFacts(read, of, id);
	return (
		limits && {
			id,
			limits,
			shifts: of === 'resource' ? shiftFacts(read, id) : null,
			placeholder: of === 'resource' ? placeholderFacts(read, id) : null,
			custom: customFields(read.index, of, id, shown),
		}
	);
}

export function extraRows(x: Extras): RowFact<ExtraRow>[] {
	const row = (key: ExtraRow, label: string, value: string): RowFact<ExtraRow> => ({
		key,
		label,
		value: value || D.notSet,
		unset: value === '',
	});
	return [
		row('limits', T.limits.title, x.limits.summary),
		...(x.shifts ? [row('shifts', shiftStrings.title, x.shifts.summary)] : []),
		...(x.placeholder
			? [
					row(
						'placeholder',
						placeholderStrings.title,
						x.placeholder.marked ? placeholderStrings.yes : '',
					),
				]
			: []),
		...x.custom.map((f) => row(`custom:${f.attr}`, f.name, f.summary)),
	];
}
