// SPDX-License-Identifier: GPL-2.0-or-later
/** A row of CostsTable.svelte. */
export interface CostsRow {
	readonly id: string;
	readonly name: string;
	/** A second line: what a narrow screen has no column for. */
	readonly sub?: string;
	/** Beside the name: "Added", "Removed". */
	readonly tag?: string;
	/** The amounts, one for each column. */
	readonly cells: readonly string[];
	/** Which of the cells is over its budget. */
	readonly over?: number;
	/** 1-based, in a tree. */
	readonly level?: number;
	readonly expandable?: boolean;
	readonly expanded?: boolean;
	/** Not in the plan: it has no details to open. */
	readonly fixed?: boolean;
}
