// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the "New file…" dialog (phase-4.md 21; T27b), which loads lazily with it
 * (components/NewFileDialog.svelte and NewFileForm.svelte, state/new-file.ts). What a first load
 * shows of the feature, the switcher's "+" and the "Not included" mark, is in strings.ts
 * (`editor.newFile`, `editor.notIncluded`).
 */
import type { NewFileProblem } from './workspace/paths';
import type { NoopReason, RefusalReason } from './tjp/edit/types';

/** One plain sentence for each reason a name is refused (paths.ts `newFileProblem`). */
const nameProblems = {
	invalid:
		'Use a name like people.tji or parts/build.tji: no empty parts, no “.” or “..”, and no backslashes.',
	'bad-suffix': 'The name must end in .tji.',
	unsafe:
		'A file name cannot hold “${”, “$(” or control characters, because TaskJuggler would read them as something else.',
	exists: 'A file with this name is already in the plan (letter case does not matter).',
	clash:
		'This name clashes with a folder or a file already in the plan (letter case does not matter).',
} as const satisfies Record<NewFileProblem, string>;

/** Why the include line cannot be written (include-check.ts `canInclude`), where it differs from the rest. */
const includeProblems: Partial<Record<RefusalReason | NoopReason, string>> = {
	'already-set': 'An include in the plan already reads this file.',
	'syntax-error':
		'The main file has a syntax error where the include would go. Fix it in the text first.',
	'text-only':
		'The place for the include line is written with macros, so it cannot be added here. Add the include line in the text instead.',
	'unsupported-form':
		'The main file has no project header of its own, so there is no place for the include line.',
	stale: 'The plan changed in the meantime. Try again.',
};

export const newFileStrings = {
	title: 'New file',
	lead: 'The file starts empty and is included from the main file, so what you write in it is part of the plan.',
	name: 'Name',
	namePlaceholder: 'people.tji',
	nameHint: 'Ends in .tji if you leave that out. Folders are fine, like parts/build.tji.',
	/** Under the field when the name is completed: "Will be created as people.tji". */
	createdAs: (name: string) => `Will be created as ${name}`,
	kind: 'What it is for',
	kinds: {
		people: {
			label: 'People and settings',
			hint: 'Included near the top of the main file, so that tasks can use the people it declares.',
		},
		tasks: {
			label: 'Tasks',
			hint: 'Included at the end of the main file.',
		},
	},
	create: 'Create',
	cancel: 'Cancel',
	nameProblems,
	/** The sentence for an include the plan would refuse; the name's own problems are `nameProblems`. */
	includeProblem: (reason: RefusalReason | NoopReason): string =>
		includeProblems[reason] ?? 'The include line cannot be added to the main file.',
	noPlan: 'Open a plan first.',
	/** The toast and the undo entry's name for the include line. */
	included: (name: string) => `Included ${name}`,
} as const;
