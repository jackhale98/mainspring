// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `canInclude` (phase-4.md 21, "New file…"): what `addInclude` would answer for a file before it
 * is created, so the caller creates it only when the include will be written and never leaves a
 * stray file behind. Kept apart from include-add.ts, whose handler apply.ts imports.
 *
 * The flow: `newFileProblem(name, files, 'include')` (paths.ts) for the name, then
 * `canInclude(snapshot, index, name, kind)`; only when that is null, `Workspace.addFile(name, '')`
 * and the intent `{ type: 'addInclude', file: name, kind }` through the dispatcher. The index must
 * be built from `snapshot` (`stale` otherwise).
 */
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SymbolIndex } from '../index';
import { applyIntent } from './apply';
import type { IncludeKind, Noop, Refused, WorkspacePath } from './types';

/**
 * Null when `addInclude` would write the include for `file` (in the workspace or about to be
 * added), else its refusal or no-op (`already-set`: an include names the file already).
 */
export function canInclude(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	file: WorkspacePath,
	kind: IncludeKind,
): Refused | Noop | null {
	const r = applyIntent(ws, index, { type: 'addInclude', file, kind, adding: true });
	return r.status === 'edit' ? null : r;
}
