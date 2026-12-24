// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "Move to file…" (phase-4.md 38), the logic of the dialog (inspector/MoveFileSheet.svelte), loaded
 * with it: the files a task or person can go to, what a move to one would answer, and the move.
 *
 * As "New file…" does (new-file.ts), nothing is made before the edit API has said yes: `moveAnswer`
 * checks a new name first, then the move itself (`checkMove`). The move is one undo step. Undo of a
 * move to a new file leaves that file in the plan, empty and "Not included".
 */
import { moveFileStrings as M } from '../strings-movefile';
import { newFileStrings as N } from '../strings-newfile';
import '../tjp/edit/file-move';
import { checkMove } from '../tjp/edit/file-move-check';
import type { PropertyKind } from '../tjp/index';
import type { WorkspacePath } from '../tjp/edit/types';
import { newFileProblem } from '../workspace/paths';
import type { NewFileHost } from './new-file';

/** What is moved: a task or a person, by id. */
export interface Moving {
	readonly kind: PropertyKind;
	readonly id: string;
}

export type MoveHost = Omit<NewFileHost, 'openFile'>;

export interface MoveFileAnswer {
	/** Why it cannot go there: a code for the tests and the sentence for the dialog. */
	readonly issue: { readonly code: string; readonly message: string } | null;
	readonly reordered: boolean;
}

const no = (code: string, message: string): MoveFileAnswer => ({
	issue: { code, message },
	reordered: false,
});

/** The files it can go to: the plan's own (the main file, then the `.tji` files), without its own. */
export function moveTargets(host: MoveHost, own: WorkspacePath): WorkspacePath[] {
	const ws = host.workspace?.snapshot();
	if (!ws) return [];
	const included = [...ws.includes.order].filter((p) => p !== ws.entry && p.endsWith('.tji'));
	return [ws.entry, ...included.sort()].filter((p) => p !== own && ws.files.has(p));
}

/** What moving `what` to `file` would answer now; `isNew`: the file is to be made for it. */
export function moveAnswer(
	host: MoveHost,
	what: Moving,
	file: WorkspacePath,
	isNew: boolean,
): MoveFileAnswer {
	const ws = host.workspace;
	if (ws === null || host.readOnly) return no('no-plan', N.noPlan);
	if (isNew) {
		const problem = newFileProblem(file, ws.snapshot().files.keys(), 'include');
		if (problem !== null) return no(problem, N.nameProblems[problem]);
	}
	// An index older than the text answers `stale`: ask for a fresh one and retry once.
	for (let attempt = 0; ; attempt++) {
		const index = host.ensureIndex();
		if (index === null) return no('no-plan', N.noPlan);
		const r = checkMove(ws.snapshot(), index, { type: 'moveToFile', ...what, file });
		if (r.refusal === null) return { issue: null, reordered: r.reordered };
		if (r.refusal.reason === 'stale' && attempt === 0) continue;
		return no(r.refusal.reason, M.problem(r.refusal.reason));
	}
}

/** Checks again, makes a new file when asked to, and moves; the answer says why when it did not. */
export async function moveToFile(
	host: MoveHost,
	what: Moving,
	name: string,
	file: WorkspacePath,
	isNew: boolean,
): Promise<MoveFileAnswer> {
	const answer = moveAnswer(host, what, file, isNew);
	const { workspace: ws, edits } = host;
	if (answer.issue !== null || ws === null || edits === null) return answer;
	if (isNew) {
		const added = ws.addFile(file, '');
		if (added !== 'added') return no(added, N.nameProblems[added]);
	}
	const outcome = await edits.dispatch(
		{ type: 'moveToFile', ...what, file },
		{ label: { text: M.moved(name, file), approx: false } },
	);
	return outcome.status === 'applied' ? answer : no(outcome.status, M.problem('stale'));
}
