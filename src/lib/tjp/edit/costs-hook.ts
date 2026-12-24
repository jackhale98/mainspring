// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What new and moved tasks need for costs (ADR-0030): filled by costs-move.ts, which loads with costs.ts, so
 * that a plan without costs does not pay for it. Without it a new task has no account, which TaskJuggler
 * takes, and `checkEdited` (task-semantics.ts) refuses a move that would leave an amount without one.
 */
import type { SourceRange, TaskId } from '../index';
import type { EditContext, EditOp, Refused } from './types';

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
