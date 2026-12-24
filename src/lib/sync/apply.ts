// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Applying text from the provider to the workspace (sync/types.ts, "Applying remote text", steps 2
 * to 4; 18.8, ADR-0008 #1 amended): paths the workspace lacks are added with `Workspace.addFile`
 * with their text (not an undo step), and every other file the text changes goes in **one**
 * `Workspace.apply`, labelled ("Merged changes from GitHub"): one undo step, both stacks kept.
 * Without a label it is no undo step: the caller then fits the history to it (history-remote.ts).
 *
 * - **Nothing to text it did not see.** The files are checked against the snapshot the text was
 *   computed from before anything is added: a file that changed since is `stale`, and nothing is
 *   added or applied. `Workspace.apply` checks the versions again.
 * - **All or nothing.** Every path to add is checked first (`newFileProblem` through `addFile`'s
 *   own rules can only be known by trying, so the workspace's path lookup is asked first): a path
 *   that exists in another letter case (`exists`, `clash`) is refused with nothing changed, and
 *   the caller surfaces it (`clashes`).
 * - **Minimal changes.** Each file's change is the span between the common prefix and suffix of
 *   its text now and the target, so the editor's selection and marks outside it stay put.
 * - A target equal to the workspace applies nothing (no empty step).
 */
import { Transaction } from '@codemirror/state';
import { changeSetOf } from '../tjp/document';
import { historyLabel } from '../workspace/history-steps';
import { newFileProblem } from '../workspace/paths';
import type { Workspace, WorkspaceSnapshot } from '../workspace/workspace';
import type { WorkspacePath } from '../storage/types';

export type ApplyResult =
	| { readonly kind: 'applied'; readonly added: readonly WorkspacePath[]; readonly version: number }
	| { readonly kind: 'unchanged' }
	| { readonly kind: 'stale' }
	/** Paths that differ from a workspace file only by case: nothing was changed. */
	| { readonly kind: 'clash'; readonly paths: readonly WorkspacePath[] };

let serial = 0;

/** The change from `a` to `b` as one replacement of the span between their common ends. */
export function spanChange(a: string, b: string): { from: number; to: number; insert: string } {
	let start = 0;
	const max = Math.min(a.length, b.length);
	while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
	let end = 0;
	while (
		end < max - start &&
		a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)
	) {
		end++;
	}
	return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
}

/**
 * Makes the workspace hold `target` (every path of it), from `from`, the snapshot `target` was
 * computed from (module comment).
 */
export function applyTexts(
	ws: Workspace,
	from: WorkspaceSnapshot,
	target: ReadonlyMap<WorkspacePath, string>,
	label: string | null,
): ApplyResult {
	const now = ws.snapshot();
	for (const [p, f] of from.files)
		if (now.files.get(p)?.version !== f.version) return { kind: 'stale' };
	if (now.files.size !== from.files.size) return { kind: 'stale' };
	const add: WorkspacePath[] = [];
	const lookup: WorkspacePath[] = [...now.files.keys()];
	for (const p of target.keys()) if (!now.files.has(p)) add.push(p);
	const clashes = add.filter((p) => {
		const problem = newFileProblem(p, lookup.concat(add.filter((q) => q !== p)), 'plan');
		return problem === 'exists' || problem === 'clash';
	});
	if (clashes.length > 0) return { kind: 'clash', paths: clashes.sort() };
	const changes: Record<WorkspacePath, ReturnType<typeof changeSetOf>> = {};
	const base: Record<WorkspacePath, number> = {};
	for (const [p, f] of now.files) {
		const want = target.get(p);
		const text = f.text.toString();
		if (want === undefined || want === text) continue;
		changes[p] = changeSetOf(spanChange(text, want), text.length);
		base[p] = f.version;
	}
	if (add.length === 0 && Object.keys(changes).length === 0) return { kind: 'unchanged' };
	for (const p of add.sort()) {
		const r = ws.addFile(p, target.get(p) ?? '');
		if (r !== 'added') return { kind: 'clash', paths: [p] };
	}
	if (Object.keys(changes).length > 0) {
		const r = ws.apply(
			{ id: `sync-${++serial}`, intent: { type: 'sync' }, base, changes },
			{
				origin: 'intent',
				annotations: [label === null ? Transaction.addToHistory.of(false) : historyLabel.of(label)],
				userEvent: 'input.sync',
			},
		);
		if (r === 'stale') return { kind: 'stale' };
	}
	return { kind: 'applied', added: add, version: ws.snapshot().version };
}
