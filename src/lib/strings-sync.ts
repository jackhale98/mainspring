// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the Sync panel, which loads lazily with it (phase-4.md 11.2; T14): what the state
 * means in one plain sentence, the panel's rows and buttons, the queue and the review of a merge
 * (T14 part two). The status control's labels and the location line are first-load copy
 * (strings.ts `sync`); the Commit sheet's own copy is strings-commit.ts. T7 added the controller's
 * messages ("Merged changes from GitHub", ...) and the commit message's words.
 */
export const syncStrings = {
	title: 'Sync',
	where: 'Where it lives',
	lastKept: 'Last kept',
	/** How the plan reaches its place (`panel.ts` `savingLine`). */
	saving: 'Saving',
	savingHow: {
		folder: 'When you press Save (Ctrl or Cmd+S)',
		folderAuto: 'Automatically, a moment after each change',
		github: 'When you commit (Ctrl or Cmd+S)',
	},
	/** The panel's entry to the Settings sheet (T17). */
	settings: 'Settings…',
	/** The panel's file buttons (T15); the chooser has the same two. */
	saveTo: 'Save to folder…',
	saveToGitHub: 'Save to GitHub…',
	exportPlan: 'Export plan files',
	/** Those buttons wait for the lazy part behind them (a tap then opens its picker at once). */
	preparing: 'Getting ready…',
	prepareFailed: 'Could not load this part. Check your connection, then reload the page.',
	/** The panel's two lists for a plan on GitHub (T42; strings-versions.ts has their copy). */
	branch: 'Branch',
	/** The panel's header while a list shows, and its way back. */
	lists: { branches: 'Branches', versions: 'Past versions' },
	back: 'Back',
	pastVersions: 'Past versions',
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
			/** With the time of the next attempt (`retryAt`), as the person reads the clock. */
			retryingAt: (time: string) => `The last attempt did not go through. Trying again at ${time}.`,
		},
		conflict: {
			github: 'GitHub has changes to the same tasks as yours. Choose what to keep.',
			folder: 'The folder has changes to the same tasks as yours. Choose what to keep.',
		},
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
		/** Why a provider failed, when the kind is worth saying (`panel.ts` `failedSentence`). */
		failedKind: {
			'rate-limited': 'GitHub is limiting requests for now. Try again in a few minutes.',
			permission: 'This account cannot change this place. Your text is safe in this browser.',
			'not-found': 'The place this plan lives in is gone. Your text is safe in this browser.',
			quota: 'There is no room left there. Your text is safe in this browser.',
			'too-large': 'The plan is larger than this place accepts. Your text is safe in this browser.',
			server: 'The last save did not go through. Your text is safe in this browser.',
		},
		past: 'A past version is open, read only. Your plan is as you left it.',
		readOnly: 'This plan is open in another tab, so it is read-only here.',
	},
	/** The panel's buttons (`panel.ts` `PanelAction`). */
	actions: {
		save: 'Save',
		commit: 'Commit and push…',
		sync: { github: 'Sync now (pull and push)', folder: 'Check the folder' },
		/** By what the location needs: the folder's permission, or the account's sign-in. */
		reconnect: {
			granted: 'Reconnect',
			prompt: 'Allow access to the folder',
			'signed-out': 'Reconnect',
			denied: 'Try again',
		},
		resolve: (n: number) =>
			n === 0 ? 'Apply the merge…' : n === 1 ? 'Resolve 1 conflict…' : `Resolve ${n} conflicts…`,
		acceptReview: (n: number) =>
			n === 1 ? 'Accept the warning and commit' : `Accept the ${n} warnings and commit`,
	},
	/** What a tap on Save or Sync came to, in a sentence the panel keeps under its buttons. */
	result: {
		saved: 'Saved to the folder.',
		upToDate: 'Already up to date.',
		pulled: 'Got the latest changes.',
		committed: 'Committed and pushed to GitHub.',
		queued: {
			offline: 'Kept. It will be sent when you are back online.',
			'needs-access': 'Kept. It will be sent once you reconnect.',
			retrying: 'Kept. Trying again shortly.',
		},
		merged: 'Merged. Check the plan, then commit the merge.',
		conflict: 'There are conflicts to resolve first.',
		reconnected: 'Connected again.',
		stillNeedsAccess: 'Still not connected.',
		failed: 'That did not go through. Your text is safe in this browser.',
	},
	/** The commits waiting to be sent (7.3), and discarding one (8.1 #6). */
	queue: {
		heading: 'Waiting to be sent',
		/** "10:42 · 2 files". */
		meta: (when: string, files: number) => `${when} · ${files === 1 ? '1 file' : `${files} files`}`,
		discard: 'Discard…',
		discardLabel: (subject: string) => `Discard the queued commit “${subject}”`,
		askTitle: 'Discard this queued commit?',
		askText:
			'Its changes stay in your plan, but they are not sent unless you commit them again. You can export the plan files first.',
		discardYes: 'Discard commit',
		keep: 'Keep it',
		export: 'Export plan files',
		discarded: 'Discarded the queued commit.',
	},
	/** A merge with something new in its schedule (phase-4.md 26) and what the sides changed. */
	review: {
		error: 'Error',
		warning: 'Warning',
		errorsHeading: 'Errors to fix',
		warningsHeading: 'New warnings',
		errorsIntro:
			'The merged plan has errors, so it cannot be committed. Fix them in the text; this goes away when the plan schedules.',
		warningsIntro:
			'Neither version had these warnings. Check them, then accept to commit the merge.',
		showInText: 'Show in text',
		/** An engine message with its place: "plan.tjp, line 4". */
		where: (file: string, line: number | null) => (line === null ? file : `${file}, line ${line}`),
		edits: 'What changed on each side',
		sideMine: 'Your change',
		sideTheirs: { github: 'GitHub’s change', folder: 'The folder’s change' },
		added: 'Added this file',
		removed: 'Removed this file',
		fromLine: (n: number) => `From line ${n}`,
		more: (n: number) => (n === 1 ? '1 more line' : `${n} more lines`),
		before: 'Before',
		after: 'After',
		none: 'No lines',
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
		rename: (from: string, to: string) => `rename '${from}' to '${to}'`,
		progress: (task: string, percent: string) => `set '${task}' to ${percent} % complete`,
		noProgress: (task: string) => `clear the progress of '${task}'`,
		size: (kind: string, task: string, from: string | null, to: string) =>
			from === null
				? `set the ${kind} of '${task}' to ${to}`
				: `change the ${kind} of '${task}' from ${from} to ${to}`,
		change: (what: readonly string[], whose: string) =>
			`change the ${what.length < 2 ? (what[0] ?? '') : `${what.slice(0, -1).join(', ')} and ${what.at(-1) ?? ''}`} of ${whose}`,
		/** What `change` calls a task's settings; any other is `other`. */
		attribute: {
			complete: 'progress',
			start: 'start date',
			end: 'end date',
			minstart: 'earliest start',
			maxend: 'latest end',
			priority: 'priority',
			scheduling: 'scheduling',
			milestone: 'milestone',
			responsible: 'person responsible',
			flags: 'flags',
			note: 'note',
			journalentry: 'status',
			links: 'links',
		},
		other: 'settings',
		timeOff: 'time off',
		limits: 'limits',
		setBaseline: (name: string) => `set baseline '${name}'`,
		deleteBaseline: (name: string) => `delete baseline '${name}'`,
		addScenario: (name: string) => `add scenario '${name}'`,
		deleteScenario: (name: string) => `delete scenario '${name}'`,
		addPerson: (person: string) => `add ${person} to the people`,
		removePerson: (person: string) => `remove ${person} from the people`,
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
