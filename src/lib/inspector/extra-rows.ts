// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The settings release 6 adds to the details (phase-5.md, T18), as rows like the others: what each
 * says of itself while it is closed. One that the plan does not set is offered by "Add a setting" in
 * a sheet. Lazy (the details' depth chunk).
 */
import { detailStrings as D, fieldStrings as T } from '../strings-details';
import type { PropertyKind, SymbolIndex } from '../tjp/index';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { limitFacts, type LimitFacts } from './limit-rows';
import type { ExtraRow, RowFact } from './rows';

export interface Extras {
	/** Whose they are: what was read last is shown only for the same one. */
	readonly id: string;
	readonly limits: LimitFacts;
}

export function extrasOf(
	read: { readonly ws: WorkspaceSnapshot; readonly index: SymbolIndex },
	of: PropertyKind,
	id: string,
): Extras | null {
	const limits = limitFacts(read, of, id);
	return limits && { id, limits };
}

export function extraRows(x: Extras): RowFact<ExtraRow>[] {
	const row = (key: ExtraRow, label: string, value: string): RowFact<ExtraRow> => ({
		key,
		label,
		value: value || D.notSet,
		unset: value === '',
	});
	return [row('limits', T.limits.title, x.limits.summary)];
}
