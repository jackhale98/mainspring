// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the Sync panel, which loads lazily with it (phase-4.md 11.2; T14): what the state
 * means in one plain sentence, and the panel's rows. The status control's labels and the location
 * line are first-load copy (strings.ts `sync`). T7 adds the controller's messages ("Merged changes
 * from GitHub", ...) and T14 part two the Commit, Sync and Save copy here.
 */
export const syncStrings = {
	title: 'Sync',
	where: 'Where it lives',
	lastKept: 'Last kept',
	/** The panel's file buttons (T15); the chooser has the same two. */
	saveTo: 'Save to folder…',
	exportPlan: 'Export plan files',
	/** Those buttons wait for the lazy part behind them (a tap then opens its picker at once). */
	preparing: 'Getting ready…',
	prepareFailed: 'Could not load this part. Check your connection, then reload the page.',
	/** Nothing has been kept yet. */
	notYet: 'Not yet',
	/** One plain sentence for each state (`lib/sync/panel.ts` picks it). */
	state: {
		sample:
			'This is a sample. Your first change keeps a copy in this browser; the sample itself never changes.',
		browserOnly: 'Your plan is kept in this browser as you make changes. It is not sent anywhere.',
		saved: 'Everything is saved.',
		changes: (n: number) =>
			`${n === 1 ? '1 file has' : `${n} files have`} changes that are not saved yet.`,
		working: {
			saving: 'Saving your changes.',
			committing: 'Committing your changes.',
			pulling: 'Getting the latest version.',
			checking: 'Checking that the plan still schedules.',
		},
		queued: {
			offline: (n: number) =>
				`You are offline. ${n === 1 ? '1 change is' : `${n} changes are`} waiting to be sent.`,
			'needs-access': 'Your changes are waiting. Sign in again to send them.',
			retrying: 'The last attempt did not go through. Trying again shortly.',
		},
		conflict: 'Your changes and the saved version changed the same things. Choose which to keep.',
		blocked: 'The plan does not schedule, so it cannot be committed. Fix the errors first.',
		review: (n: number) =>
			`The merged plan has ${n === 1 ? 'a warning' : `${n} warnings`} that neither version had. Check ${n === 1 ? 'it' : 'them'} before committing.`,
		access: {
			granted: 'This place can be used.',
			prompt: 'Allow access to the folder again to keep saving.',
			'signed-out': 'Sign in to keep syncing.',
			denied: 'This account cannot use this place.',
		},
		failedStore: {
			default:
				'Your latest changes could not be kept in this browser. They are only in this tab, and closing it loses them.',
			quota:
				'This browser has no room left to keep the plan. Your changes are only in this tab. Copy the text to keep them.',
			'not-owner':
				'Another tab took this plan before your latest changes were kept. They are only in this tab: copy the text to keep them.',
		},
		failedProvider: 'The last save did not go through. Your text is safe in this browser.',
		readOnly: 'This plan is open in another tab, so it is read-only here.',
	},
	/** The undo step of text from the provider (18.8, ADR-0008 #1 amended): one labelled step. */
	undo: {
		mergedGitHub: 'Merged changes from GitHub',
		pulledGitHub: 'Took changes from GitHub',
		reloaded: 'Reloaded from disk',
		mergedDisk: 'Merged changes from disk',
	},
	/**
	 * The generated commit message (phase-4.md 6.5; sync/commit-message.ts). Clauses start in
	 * lower case; the subject joins the first few and capitalizes the first. Task names are quoted
	 * as written.
	 */
	message: {
		add: (task: string) => `add '${task}'`,
		remove: (task: string) => `remove '${task}'`,
		move: (task: string, by: string, later: boolean) =>
			`move '${task}' ${by} ${later ? 'later' : 'earlier'}`,
		ends: (task: string, by: string, later: boolean) =>
			`end '${task}' ${by} ${later ? 'later' : 'earlier'}`,
		assign: (person: string, task: string) => `add ${person} to '${task}'`,
		unassign: (person: string, task: string) => `remove ${person} from '${task}'`,
		more: (n: number) => `and ${n} more ${n === 1 ? 'change' : 'changes'}`,
		/** No schedule change to name: the files. */
		edit: (files: readonly string[]) =>
			files.length === 1 ? `Edit ${files[0] ?? ''}` : `Edit ${files.length} files`,
		merge: 'Merge changes from GitHub',
		days: (n: number) => (n === 1 ? '1 day' : `${n} days`),
		hours: (n: number) => (n === 1 ? '1 hour' : `${n} hours`),
		minutes: (n: number) => (n === 1 ? '1 minute' : `${n} minutes`),
		/** Body lines. */
		dates: (from: string, to: string) => `${from} -> ${to}`,
		finish: (from: string, to: string) => `Finish: ${from} -> ${to}`,
		booked: (list: string) => `Booked time: ${list}`,
		bookedOne: (person: string, sign: string, hours: string) => `${person} ${sign}${hours} h`,
		files: (list: string) => `Files: ${list}`,
	},
} as const;
