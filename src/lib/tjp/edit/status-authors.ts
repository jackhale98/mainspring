// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What becomes of the status notes of a deleted person (ADR-0029): the note stays and its `author` goes, with
 * the name in front of the headline, as for an author declared after the task (status-write.ts `authorAt`).
 *
 * The note planners load late, so `deleteResource` asks here through `NOTES` (resource-tree.ts): every view
 * that deletes a person imports this module. Without it, and for a note the app cannot write (a macro, a
 * form of its own, an entry outside a task), the person is still named there: `unfixable-reference`.
 */
import { NOTES } from './resource-tree';
import { planSetStatusNote } from './status-notes';
import { statusNotes } from './status-read';
import { headlineWords } from './status-text';
import { isNoop, isRefused, type EditOp, type SourceRange } from './types';

NOTES.release = (ctx, gone) => {
	const { ws, index } = ctx;
	const at: SourceRange[] = [];
	const ops: EditOp[] = [];
	for (const task of index.tasks.keys())
		for (const n of statusNotes(ws, index, task)) {
			if (n.author === null || !gone.has(n.author) || n.locked) continue;
			const name = headlineWords(index.resources.get(n.author)?.name ?? '') || n.author;
			const start = `${name}: `;
			const plan = planSetStatusNote(ctx, {
				type: 'setStatusNote',
				task,
				at: n.at,
				basedOn: index.version,
				note: {
					date: n.date,
					headline: n.headline.startsWith(start) ? n.headline : start + n.headline,
					alert: n.alert,
					author: null,
					details: n.details,
				},
			});
			if (isRefused(plan) || isNoop(plan)) continue;
			at.push(n.at);
			ops.push(...plan);
		}
	return { at, ops };
};
