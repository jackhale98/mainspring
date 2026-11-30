// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "New file…" (phase-4.md 21; T27b), the logic of the dialog (components/NewFileDialog.svelte), loaded
 * with it. The flow the engine half settled (T27a):
 *
 * 1. `newFileProblem` (paths.ts) checks the name against the workspace's files;
 * 2. `canInclude` (include-check.ts) asks the edit API, on an index of the text now, whether the
 *    include line will be written (the same refusal or no-op the intent would give), before
 *    anything is created. A refusal is said in a sentence and nothing is created;
 * 3. only then `Workspace.addFile(name, '')` (not an undo step), the intent `addInclude` through
 *    the edit dispatcher (one undo step: Undo takes the include line out and the file stays,
 *    "Not included"), and the new file opens in the editor.
 *
 * `completeName` adds `.tji` to a name that has no extension, so "people" is "people.tji".
 */
import type { EditDispatcher } from './edits.svelte';
import type { SymbolIndex } from '../tjp/index';
import { canInclude } from '../tjp/edit/include-check';
import type { IncludeKind, WorkspacePath } from '../tjp/edit/types';
import { newFileStrings as N } from '../strings-newfile';
import { newFileProblem } from '../workspace/paths';
import type { Workspace } from '../workspace/workspace';

/** What the dialog needs of the app (AppState satisfies it). */
export interface NewFileHost {
	readonly workspace: Workspace | null;
	readonly readOnly: boolean;
	readonly edits: Pick<EditDispatcher, 'dispatch'> | null;
	ensureIndex(): SymbolIndex | null;
	openFile(path: WorkspacePath): void;
}

/** Why a file cannot be made: a code for the tests and the sentence for the dialog. */
export interface NewFileIssue {
	readonly code: string;
	readonly message: string;
}

/** The name as it will be made: trimmed, and `.tji` added when the last part has no extension. */
export function completeName(raw: string): string {
	const name = raw.trim();
	const base = name.slice(name.lastIndexOf('/') + 1);
	return base !== '' && !base.includes('.') ? `${name}.tji` : name;
}

const NO_PLAN: NewFileIssue = { code: 'no-plan', message: N.noPlan };

/**
 * Why `name` (already completed) cannot be made as a file for `kind` now, or null when it can: the
 * name's own problem first, then the include line's.
 */
export function newFileIssue(
	host: NewFileHost,
	name: string,
	kind: IncludeKind,
): NewFileIssue | null {
	const ws = host.workspace;
	if (ws === null || host.readOnly) return NO_PLAN;
	const problem = newFileProblem(name, ws.snapshot().files.keys(), 'include');
	if (problem !== null) return { code: problem, message: N.nameProblems[problem] };
	// An index older than the text answers `stale`: ask for a fresh one and retry once.
	for (let attempt = 0; ; attempt++) {
		const index = host.ensureIndex();
		if (index === null) return NO_PLAN;
		const refusal = canInclude(ws.snapshot(), index, name, kind);
		if (refusal === null) return null;
		const reason = refusal.reason;
		if (reason === 'stale' && attempt === 0) continue;
		return { code: `include:${reason}`, message: N.includeProblem(reason) };
	}
}

export type NewFileResult =
	| { readonly status: 'refused'; readonly issue: NewFileIssue }
	/** Made and opened; `included` is false only when the include line was refused after all. */
	| { readonly status: 'created'; readonly included: boolean };

/** Checks again, then creates the file, includes it and opens it (module comment). */
export async function createNewFile(
	host: NewFileHost,
	name: string,
	kind: IncludeKind,
): Promise<NewFileResult> {
	const issue = newFileIssue(host, name, kind);
	if (issue !== null) return { status: 'refused', issue };
	const ws = host.workspace;
	const edits = host.edits;
	if (ws === null || edits === null) return { status: 'refused', issue: NO_PLAN };
	const added = ws.addFile(name, '');
	if (added !== 'added') {
		return { status: 'refused', issue: { code: added, message: N.nameProblems[added] } };
	}
	const outcome = await edits.dispatch(
		{ type: 'addInclude', file: name, kind },
		{ label: { text: N.included(name), approx: false } },
	);
	host.openFile(name);
	return { status: 'created', included: outcome.status === 'applied' };
}
