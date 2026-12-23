// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of branches and past versions (phase-4.md 44, T42), which loads lazily with them: the Sync
 * panel's two lists, the bar over an open past version and what bringing one back says.
 */
import type { StorageErrorKind } from './storage/types';

const failed: Partial<Record<StorageErrorKind, string>> & { readonly default: string } = {
	offline: 'You are offline. This needs a connection to GitHub.',
	auth: 'Your GitHub sign-in has ended. Go back and press Sync now to sign in again.',
	permission: 'This account cannot do that in this repository.',
	'rate-limited': 'GitHub is limiting requests for now. Try again in a few minutes.',
	quota: 'This browser has no room left to keep another plan.',
	'not-owner': 'Another tab took over this plan. Open it here again, then try once more.',
	default: 'That did not work. Try again.',
};

export const versionStrings = {
	loading: 'Loading…',
	retry: 'Try again',
	failed,
	branches: {
		hint: 'Uncommitted changes stay on their branch, on this device.',
		current: 'Open now',
		uncommitted: 'Uncommitted changes',
		/** Before switching from a branch that has some. */
		stay: (from: string) =>
			`Your uncommitted changes stay on ${from} and are there when you switch back. To take them along, make a new branch.`,
		switch: 'Switch',
		commit: 'Commit first',
		main: 'Default',
		make: 'New branch…',
		name: 'Name of the new branch',
		makeHint:
			'It starts from the commit your plan is based on. Changes that you have not committed go along.',
		create: 'Create branch',
		creating: 'Creating…',
		cancel: 'Cancel',
		problem: {
			empty: 'Type a name.',
			name: 'A branch name cannot have spaces or any of ~ ^ : ? * [ \\, two dots in a row, or a slash or dot at its ends.',
			exists: 'There is already a branch with this name.',
			prefix: 'GitHub cannot have both a branch and others under its name, like “a” and “a/b”.',
			busy: 'Something is still waiting to be sent or merged. Finish that first, then make the branch.',
		},
		now: (name: string) => `Now on the branch ${name}.`,
		nowLeft: (name: string, from: string) =>
			`Now on the branch ${name}. Your uncommitted changes are on ${from}.`,
		noPlan: (name: string) => `The branch ${name} has no plan in this folder.`,
		github: 'Merge or compare on GitHub',
		newTab: '(opens in a new tab)',
	},
	versions: {
		hint: 'The commits that changed this plan’s folder. Opening one does not change your plan.',
		none: 'There are no commits for this plan yet.',
		older: 'Show older versions',
		open: 'Open now',
		noPlan: 'This version has no plan in the folder: the commit removed it.',
	},
	noMessage: '(no message)',
	/** "ana · 12 Dec 2026, 14:03". */
	meta: (who: string | null, when: string | null) => [who, when].filter(Boolean).join(' · '),
	bar: {
		label: 'Past version',
		text: 'Past version',
		back: 'Back to plan',
		changes: 'Changes',
		changesLabel: 'Text changes',
		bring: 'Restore',
		bringLabel: 'Restore this version',
		only: {
			entry:
				'The main plan file had another name then, so this version can be read but not brought back.',
			lossy:
				'This version has bytes that are not UTF-8 text, so it can be read but not brought back.',
		},
		changesTitle: 'Text changes',
		changesIntro: (subject: string) => `What “${subject}” changed.`,
		noChanges: 'This commit changed no text of the plan.',
	},
	undoLabel: (subject: string) => `Bring back “${subject}”`,
	/** `added`: files the plan did not have, which Undo leaves there. */
	brought: (subject: string, added: readonly string[]) =>
		added.length === 0
			? `Brought back “${subject}”. Undo takes it away again. Commit to keep it on GitHub.`
			: `Brought back “${subject}”, with ${added.join(', ')} added. Undo does not remove added files. Commit to keep it on GitHub.`,
	elsewhere: 'Another tab has this plan open, so the version was not brought back.',
	same: 'Your plan already has the text of that version.',
	clash: (paths: readonly string[]) =>
		`Not brought back: ${paths.join(', ')} differs from a file of your plan only in upper and lower case.`,
};

/** The sentence for a failure. */
export const versionProblem = (kind: StorageErrorKind): string => failed[kind] ?? failed.default;
