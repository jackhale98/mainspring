// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the conflict view, which loads lazily with it (phase-4.md 8.3, 11.1, 11.2; T16): the
 * header, the groups, the choices and what each one does, the Apply and check steps, and the
 * download. The panel's strip and button are strings-sync.ts, the first load's status is strings.ts.
 *
 * "Theirs" is GitHub's or the folder's: the words that name the other side are keyed by place.
 */
export type Place = 'github' | 'folder';

export const conflictStrings = {
	title: 'Resolve conflicts',
	/** The header: "2 conflicts with GitHub: commit 3f2a91b by octocat, 10 min. ago". */
	header: {
		github: (n: number, commit: string, author: string | null, ago: string | null) =>
			`${count(n)} with GitHub: commit ${commit} by ${author ?? 'its author'}${ago ? `, ${ago}` : ''}`,
		folder: (n: number, ago: string | null) =>
			`${count(n)} with the folder: changed on disk${ago ? `, ${ago}` : ''}`,
	},
	intro: {
		github: 'GitHub has changes to the same tasks as yours. Choose what to keep for each one.',
		folder: 'The folder has changes to the same tasks as yours. Choose what to keep for each one.',
	},
	/** The two sides' names, as columns and in the choices. */
	side: {
		mine: 'You',
		theirs: { github: 'GitHub', folder: 'The folder' } satisfies Record<Place, string>,
		before: 'Before',
	},
	/** A side with nothing in it. */
	none: {
		deleted: 'Deleted',
		absent: 'Not there',
		noLines: 'No lines',
	},
	/** What kind of block a group is about, before its name. */
	owner: {
		task: 'Task',
		resource: 'Resource',
		project: 'Project',
		other: 'Plan text',
	},
	/** The group's own words, by what changed. */
	block: {
		'both-edited': 'You and the other side both changed this.',
		'deleted-ours': 'You deleted this, and the other side changed it.',
		'deleted-theirs': 'The other side deleted this, and you changed it.',
		'added-twice': 'Both sides added this.',
		'added-twice-both': 'Both sides added something here.',
	},
	text: 'You and the other side both changed this text.',
	file: {
		'deleted-ours': 'You deleted this file, and the other side changed it.',
		'deleted-theirs': 'The other side deleted this file, and you changed it.',
		'added-twice': 'Both sides added a file with this name.',
	},
	attribute: (attr: string) => attr,
	inFile: (file: string) => `in ${file}`,
	/** A line count for a long block. */
	lines: (n: number) => (n === 1 ? '1 line' : `${n} lines`),
	/** The choices (radio buttons) and what the chosen one does. */
	choose: {
		legend: 'What to keep',
		ours: 'Keep mine',
		theirs: 'Take theirs',
		both: 'Keep both',
		edit: 'Edit…',
	},
	effect: {
		unchosen: 'Nothing chosen yet.',
		ours: (hasOurs: boolean, side: string) =>
			hasOurs
				? `Your version stays. ${side}’s is left out.`
				: `It stays removed, as in your plan. ${side}’s is left out.`,
		theirs: (hasTheirs: boolean, side: string) =>
			hasTheirs
				? `${side}’s version replaces yours. Yours is left out.`
				: `It is removed, as ${side} did. Yours is left out.`,
		both: (side: string) => `Yours comes first, then ${side}’s. Both are kept.`,
		edit: 'Your own text replaces both.',
	},
	/** Edit…: a text field with both versions beside it. */
	edit: {
		label: 'Your text',
		hint: 'This replaces both versions. It starts as your version.',
		startMine: 'Start from mine',
		startTheirs: (side: string) => `Start from ${side}’s`,
		startBoth: 'Start from both',
		showInText: 'Show mine in the text',
	},
	/** The foot of the view. */
	buttons: {
		later: 'Later',
		apply: (n: number) => (n === 1 ? 'Apply 1 choice' : `Apply ${n} choices`),
		applying: 'Applying…',
		download: 'Download both versions',
		downloading: 'Preparing…',
		close: 'Close',
		commit: 'Commit merge',
		save: 'Save',
		review: 'Review and commit',
	},
	/** Under Apply, while it cannot be pressed. */
	remaining: (n: number) =>
		n === 1 ? 'Choose what to keep for 1 more conflict.' : `Choose what to keep for ${n} more conflicts.`,
	/** What the view says when it cannot apply, or what came of Apply. */
	status: {
		applying: 'Applying your choices and checking that the plan schedules…',
		newConflicts: (n: number) =>
			n === 1
				? 'The text changed since you chose. 1 conflict still needs a choice.'
				: `The text changed since you chose. ${n} conflicts still need a choice.`,
		failed: 'That did not go through. Your text and your choices are safe.',
		offline: 'You are offline. Your text and your choices are safe.',
		gone: 'The conflict is resolved: the other side’s changes are in your plan now.',
		goneFolder: 'The conflict is resolved: the folder’s changes are in your plan now.',
		later: 'Your text and the waiting changes stay as they are.',
	},
	/** After Apply. */
	done: {
		headingOk: 'The merge is applied',
		headingBlocked: 'The merge does not schedule',
		headingReview: 'The merge needs a look',
		ok: {
			github: 'The plan schedules. Commit the merge to send it to GitHub.',
			folder: 'The plan schedules. Save it to write it to the folder.',
			nothing: 'The plan schedules. It is the same as the other side, so there is nothing to send.',
		},
		blocked: (n: number) =>
			n === 0
				? 'The check of the merged plan did not finish, so it cannot be committed yet. Try again in a moment.'
				: n === 1
					? 'The merged plan has 1 error, so it cannot be committed. Fix it in the text first.'
					: `The merged plan has ${n} errors, so it cannot be committed. Fix them in the text first.`,
		blockedNext: 'When the plan schedules, commit the merge from the Sync panel.',
		review: (n: number) =>
			n === 1
				? 'The merged plan has a warning that neither version had.'
				: `The merged plan has ${n} warnings that neither version had.`,
	},
	/** Download both versions. */
	download: {
		lossy: (files: readonly string[]) =>
			files.length === 1
				? `${files[0] ?? ''} had bytes that are not UTF-8. They appear as replacement characters in the download.`
				: `${files.join(', ')} had bytes that are not UTF-8. They appear as replacement characters in the download.`,
		downloaded: (name: string) => `Downloaded ${name}.`,
		shared: (name: string) => `Shared ${name}.`,
		failed: 'The download did not work. Your text is unchanged.',
		/** The folders inside the zip. */
		mineFolder: 'yours',
		theirsFolder: 'theirs',
	},
} as const;

function count(n: number): string {
	return n === 1 ? '1 conflict' : `${n} conflicts`;
}
