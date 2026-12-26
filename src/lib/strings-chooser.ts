// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the plan chooser and its questions, which load lazily with them (phase-4.md 11.1, 11.2;
 * T15): the chooser behind the plan chip (components/app/PlanChooser.svelte), and the "which plan?"
 * and "save anyway?" dialogs (components/app/FilesQuestions.svelte). What a first load shows, the
 * chip's accessible name, is in strings.ts (`topBar.plan`). What opening, saving and exporting say
 * afterwards is strings-storage.ts (`files`).
 */
export const chooserStrings = {
	title: 'Plans',
	/** Opens the New plan sheet, so the dots. */
	newPlan: 'New plan…',
	costs: 'Costs',
	reports: 'Reports',
	/** The plans kept in this browser, most recently changed first. */
	yourPlans: 'Your plans',
	/** Built-in plans: they open unstored and keep a copy at the first change (18.7). */
	samples: 'Samples',
	/** Where a plan kept in this browser lives, on its row (the folder's name is the location's). */
	where: {
		browser: 'Only in this browser',
		folder: (name: string) => `Folder “${name}”`,
		github: (owner: string, repo: string, branch: string) => `GitHub: ${owner}/${repo}, ${branch}`,
	},
	/** The row of the plan that is open. */
	open: 'Open now',
	/** The group of the buttons that open, save and export files. */
	files: 'Open and save',
	actions: {
		'open-folder': {
			label: 'Open folder…',
			hint: 'Work on the plan files in a folder on this computer.',
		},
		'open-files': {
			label: 'Open files…',
			hint: 'Open a copy of .tjp and .tji files. Changes stay in this browser.',
		},
		'import-folder': {
			label: 'Import folder…',
			hint: 'Open a copy of a whole folder. Changes stay in this browser.',
		},
		'import-project': {
			label: 'Import from Microsoft Project…',
			hint: 'Open a copy of a plan that Project saved as XML.',
		},
		'open-github': {
			label: 'Open from GitHub…',
			hint: 'Open a plan folder from a repository. Changes are sent with Commit.',
		},
		'save-to': {
			label: 'Save to folder…',
			hint: 'Move this plan into an empty folder on this computer.',
		},
		'save-to-github': {
			label: 'Save to GitHub…',
			hint: 'Move this plan into a folder of a repository, as one commit.',
		},
		export: {
			label: 'Export plan files',
			hint: 'Download the plan as one file, or a zip of its files.',
		},
	},
	/** What the two GitHub rows say instead of their hint while the device is offline (T11, T15). */
	githubOffline: 'You are offline. GitHub needs a connection.',
	/** "Export plan files" where the share sheet takes over (a phone). */
	exportShare: 'Share the plan files, or save them to your device.',
	/** The buttons that need a lazy part wait for it (a tap then opens the picker at once). */
	preparing: 'Getting ready…',
	prepareFailed: 'Could not load this part. Check your connection, then reload the page.',
	/** A folder or the opened files hold several plans (18.22): which one opens. */
	which: {
		title: 'Which plan?',
		text: (where: string, n: number) =>
			where === ''
				? `These files hold ${n} plans. Which one do you want to open?`
				: `“${where}” holds ${n} plans. Which one do you want to open?`,
		cancel: 'Cancel',
	},
	/** Files that had bytes that are not UTF-8 are written with replacement characters (18.11). */
	lossy: {
		title: 'Some bytes are not text',
		/** What the dialog says: the files that will be written with replacement characters. */
		text: (names: readonly string[], what: 'save' | 'export') => {
			const verb = what === 'save' ? 'saved' : 'exported';
			return names.length === 1
				? `${names[0]} will be ${verb} with replacement characters where it had bytes that are not UTF-8. Nothing is written until you agree.`
				: `${names.join(', ')} will be ${verb} with replacement characters where they had bytes that are not UTF-8. Nothing is written until you agree.`;
		},
		save: 'Save anyway',
		export: 'Export anyway',
		cancel: 'Cancel',
	},
} as const;
