// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of the "Move to file…" dialog (phase-4.md 38), which loads with it (MoveFileSheet.svelte). */
import { refusalStrings } from './strings';
import type { NoopReason, RefusalReason } from './tjp/edit/types';

/** Where the general sentence of a refusal does not fit a move. */
const refusals: Partial<Record<RefusalReason | NoopReason, string>> = {
	...refusalStrings,
	'already-set': 'It is in that file already.',
	'unknown-target': 'It no longer exists in the plan.',
	'unsupported-form':
		'That file is read in a special way (inside the project header, or with a prefix), so nothing can be moved into it here.',
	'unfixable-reference':
		'Something in the plan would be used before it is declared. Pick another file, or move what it needs first.',
	'reading-order':
		'TaskJuggler reads a plan from top to bottom, and a setting between the two places would then apply differently. Pick another file.',
};

export const moveFileStrings = {
	title: (name: string) => `Move “${name}” to a file`,
	/** Under the title: where it is now, and that nothing else changes. */
	lead: (file: string) =>
		`It is in ${file} now. Everything inside it moves along, and links to it keep working.`,
	files: 'Move it to',
	newFile: 'New file…',
	newFileHint: 'Made for it, and included in the plan.',
	main: 'The main file',
	/** The move changes the order the scheduler reads the tasks in. */
	reordered:
		'The plan is then read in another order. Where tasks compete for the same person, dates can shift.',
	kept: 'The plan stays the same; only the text moves.',
	move: 'Move',
	cancel: 'Cancel',
	/** The toast and the undo entry's name. */
	moved: (name: string, file: string) => `Move ${name} to ${file}`,
	problem: (reason: RefusalReason | NoopReason): string =>
		refusals[reason] ?? 'It cannot be moved there.',
} as const;
