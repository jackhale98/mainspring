// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What new and moved tasks need for costs (ADR-0030): filled by costs-move.ts, which loads with costs.ts, so
 * that a plan without costs does not pay for it. **The app loads costs.ts as soon as `hasCostText` says so**
 * (costs-types.ts). In such a plan a move to another group, and a new top-level task, are refused until then
 * (`costs-loading`, task-tree-plan.ts): only costs-move.ts knows which account they need.
 */
import type { SourceRange, SymbolIndex, TaskId } from '../index';
import type { EditContext, EditOp, Refused } from './types';

const WORDS = ['chargeset', 'charge'];

/**
 * Whether the text says something about a task's costs, or a macro of the plan may, also while costs are off
 * (turning them off leaves the accounts). Cheap: from the index alone, up to the first such statement.
 */
export function hasCostText(index: SymbolIndex): boolean {
	for (const t of index.tasks.values())
		if (t.attrs.some((a) => WORDS.includes(a.keyword))) return true;
	for (const m of index.macros.values())
		if (m.some((d) => WORDS.some((w) => d.words.has(w)))) return true;
	return false;
}

export const COSTS: {
	/** The first lines of a new top-level task. */
	added?: (ctx: EditContext, at: SourceRange | undefined) => readonly string[];
	/** The ops of a move that keep every amount in its account. */
	moved?: (
		ctx: EditContext,
		ops: EditOp[],
		task: TaskId,
		map: (id: TaskId) => TaskId | null,
	) => EditOp[] | Refused;
} = {};
