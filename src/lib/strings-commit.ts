// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the Commit sheet, which loads lazily with it (phase-4.md 11.1, 11.2, 18.9; T14 part
 * two): the generated message (editable), the files, the schedule check line, and what each outcome
 * of a commit asks or says. The Sync panel's copy, which the sheet shares for a merge to review, is
 * strings-sync.ts.
 */
export const commitStrings = {
	title: 'Commit to GitHub',
	titleMerge: 'Commit the merge',
	message: 'Commit message',
	messageHint: 'The first line is the summary. Change it if you like.',
	files: 'Changed files',
	showText: 'Show the text changes',
	hideText: 'Hide the text changes',
	textFailed: 'The text changes could not be loaded. Try again.',
	/** A file the provider deleted and this commit adds again (sync/types.ts `CommitDraft.readded`). */
	readded: (files: readonly string[]) =>
		files.length === 1
			? `${files[0] ?? ''} was deleted on GitHub. This commit adds it again.`
			: `${files.join(', ')} were deleted on GitHub. This commit adds them again.`,
	/** An issue linked from a task that this commit takes to 100 % (sync/closes.ts). */
	closes: (n: number, task: string) => `Close issue #${n}: ${task}`,
	closesHint: 'GitHub closes it once the commit is on the repository’s default branch.',
	/** The line under the message: what the plan's check found. */
	check: {
		checking: 'Checking that the plan schedules…',
		ok: 'The plan schedules.',
		errors: (n: number) => (n === 1 ? 'The plan has 1 error.' : `The plan has ${n} errors.`),
		blocked: (n: number) =>
			n === 1
				? 'This merge has 1 error, so it cannot be committed. Fix it in the text first.'
				: `This merge has ${n} errors, so it cannot be committed. Fix them in the text first.`,
		nothing: 'There is nothing new to commit.',
		/** The check gave no result (it crashed or timed out): no errors to list. */
		unknown: 'The check did not finish, so it is not known whether the plan schedules.',
		blockedUnknown:
			'The check of this merge did not finish, so it cannot be committed. Try again in a moment.',
	},
	/** The text changed while the sheet was open: its files, check and message are new. */
	renewed: 'The plan changed while this was open. The files and the check are up to date.',
	/** This tab no longer holds the plan (another tab took it, or it was closed). */
	gone: 'This tab no longer has this plan open for changes, so nothing can be committed from here. Close this, then open the plan again.',
	errorsHeading: 'Errors',
	showInText: 'Show in text',
	buttons: {
		commit: 'Commit',
		merge: 'Commit merge',
		anyway: 'Commit anyway',
		accept: (n: number) =>
			n === 1 ? 'Accept the warning and commit' : `Accept the ${n} warnings and commit`,
		sending: 'Committing…',
		cancel: 'Cancel',
		back: 'Back',
		reconnect: 'Reconnect',
	},
	/** The question after Commit, when files had bytes that are not UTF-8 (18.11) or errors remain. */
	ask: {
		title: 'Commit anyway?',
		errors: (n: number) =>
			n === 1
				? 'The plan has 1 error. Committing it saves the plan as it is.'
				: `The plan has ${n} errors. Committing it saves the plan as it is.`,
		lossy: (files: readonly string[]) =>
			files.length === 1
				? `${files[0] ?? ''} had bytes that are not UTF-8. It is committed with replacement characters where they were.`
				: `${files.join(', ')} had bytes that are not UTF-8. They are committed with replacement characters where those bytes were.`,
	},
	/** Nothing was sent: why. */
	problem: {
		access: {
			granted: 'This place can be used. Commit again.',
			prompt: 'Allow access to the folder again, then commit.',
			'signed-out': 'You are signed out of GitHub. Reconnect to commit.',
			denied:
				'This account cannot use this repository any more. Once it has access again, choose Reconnect to sign in with it.',
		},
		failed: {
			offline: 'You are offline. Commit again when you are back online.',
			auth: 'You are signed out of GitHub. Reconnect to commit.',
			'rate-limited': 'GitHub is limiting requests for now. Try again in a few minutes.',
			permission: 'This account cannot change this repository.',
			'not-found': 'The repository or branch is gone.',
			quota: 'This browser has no room left to keep the plan.',
			'too-large': 'The plan is larger than GitHub accepts here.',
			unsupported: 'This browser cannot do that.',
			'not-owner': 'Another tab took this plan over. Open it here again to commit.',
			server: 'The commit did not go through. Your text is safe in this browser.',
		},
		conflict: 'GitHub has changes to the same tasks as yours. Resolve them first.',
	},
	/** What is said when the sheet has closed. */
	done: {
		committed: 'Committed and pushed to GitHub.',
		nothing: 'Already up to date.',
		queued: {
			offline: 'Commit kept. It will be sent when you are back online.',
			'needs-access': 'Commit kept. It will be sent once you reconnect.',
			retrying: 'Commit kept. Trying again shortly.',
		},
		merged: 'Merged.',
	},
} as const;
