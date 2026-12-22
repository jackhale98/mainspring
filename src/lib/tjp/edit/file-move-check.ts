// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `checkMove` (phase-4.md 38, "Move to file…"): what `moveToFile` would answer, before anything is
 * done, for a file of the plan or a new one that is not there yet, so the dialog makes a new file
 * only when the move into it will be written. It also says whether the move changes the order the
 * tasks are read in: TaskJuggler schedules tasks of the same priority in that order, so where tasks
 * compete for a person, dates can shift. A top-level task moved to a new file keeps the order.
 *
 * The index must be built from the snapshot (as for `applyIntent`).
 */
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import { createFile } from '../document';
import { buildIndex, type SymbolIndex } from '../index';
import { applyIntent } from './apply';
import { snapshotAfter } from './revalidate';
import { mapHints } from './task-hints';
import type { IntentOf, Noop, Refused } from './types';

export interface MoveAnswer {
	/** Why the move cannot be done, or null when it can. */
	readonly refusal: Refused | Noop | null;
	/** The plan's tasks are read in another order after it. */
	readonly reordered: boolean;
}

export function checkMove(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	intent: IntentOf<'moveToFile'>,
): MoveAnswer {
	const same = (id: string): string => id;
	let snap = ws;
	let idx = index;
	if (!ws.files.has(intent.file)) {
		const files = new Map(ws.files).set(intent.file, createFile(intent.file, '', 'global'));
		snap = snapshotAfter({ ...ws, files }, new Map());
		idx = buildIndex(snap, mapHints(index, ws, snap, new Map(), same).hints);
	}
	const r = applyIntent(snap, idx, intent);
	if (r.status !== 'edit') return { refusal: r, reordered: false };
	if (intent.kind !== 'task') return { refusal: null, reordered: false };
	const changes = new Map(Object.entries(r.edit.changes));
	const after = snapshotAfter(snap, changes);
	const read = [...buildIndex(after, mapHints(idx, snap, after, changes, same).hints).tasks.keys()];
	const was = [...idx.tasks.keys()];
	return { refusal: null, reordered: read.some((id, i) => id !== was[i]) };
}
