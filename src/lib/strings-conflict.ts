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
	/** Editing made yours the same as theirs while the conflict waited: nothing is left to choose. */
	noneLeft: 'No conflicts are left. Apply takes in the other side’s changes.',
	intro: (side: string) =>
		`${side} has changes to the same tasks as yours. Choose what to keep for each one.`,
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
	inFile: (file: string) => `in ${file}`,
	/** A long block scrolls: its region's name for a screen reader. */
	region: (who: string, side: string) => `${who}: ${side}’s text`,
	/** The choices (radio buttons) and what the chosen one does. */
	choose: {
		/** The radio group's name: "effort of Build API" for an attribute, the group's name otherwise. */
		attribute: (attr: string, title: string) => `${attr} of ${title}`,
		other: (title: string) => `What to keep in ${title}`,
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
		hint: (fromTheirs: boolean) =>
			`This replaces both versions. It starts as ${fromTheirs ? 'theirs, since you deleted it' : 'your version'}.`,
		/** Your text in the plan changed after this was typed. */
		changed:
			'Your text in the plan has changed since you began this. Check it still says what you mean.',
		/** A comment typed into a statement that shares its line would hide what follows it. */
		inlineComment:
			'This statement shares its line with other text, so a comment here would hide it. The comment is left out.',
		startMine: 'Start from mine',
		startTheirs: (side: string) => `Start from ${side}’s`,
		startBoth: 'Start from both',
		showInText: 'Show mine in the text',
	},
	/** The foot of the view. */
	buttons: {
		later: 'Later',
		/** "Apply" until every conflict has a choice, then the count (N1). */
		apply: (n: number | null) =>
			n === null || n === 0 ? 'Apply' : n === 1 ? 'Apply 1 choice' : `Apply ${n} choices`,
		applying: 'Applying…',
		download: 'Download both versions',
		downloading: 'Preparing…',
		close: 'Close',
		commit: 'Commit merge',
		save: 'Save',
		review: 'Review and commit',
		reconnect: 'Allow access',
	},
	/** Under Apply, while it cannot be pressed. */
	remaining: (n: number) =>
		`Choose what to keep for ${n === 1 ? '1 more conflict' : `${n} more conflicts`}.`,
	/** What the view says when it cannot apply, or what came of Apply. */
	status: {
		applying: 'Applying your choices and checking that the plan schedules…',
		newConflicts: (n: number) =>
			`The text changed since you chose. ${n === 1 ? '1 conflict needs' : `${n} conflicts need`} a choice.`,
		failed: 'That did not go through. Your text and your choices are safe.',
		offline: 'You are offline. Your text and your choices are safe.',
		gone: 'The conflict is resolved: the other side’s changes are in your plan now.',
	},
	/** After Apply. */
	done: {
		headingOk: 'The merge is applied',
		headingBlocked: 'The merge does not schedule',
		headingReview: 'The merge needs a look',
		ok: {
			github: 'The plan schedules. Commit the merge to send it to GitHub.',
			folder: 'The plan schedules. Save it to write it to the folder.',
			/** A folder's merge that does not schedule: Save stays (18.9), and the errors are said. */
			errors: (n: number) =>
				`The merged plan has ${n === 1 ? '1 error' : `${n} errors`}. A folder is saved as it is: save it anyway, or fix ${n === 1 ? 'it' : 'them'} in the text first.`,
			errorsUnknown:
				'The check of the merged plan did not finish, so it is not known whether it schedules. A folder is saved as it is.',
			nothing: {
				github: 'The plan schedules. It is the same as GitHub, so there is nothing to send.',
				folder: 'The plan schedules. It is the same as the folder, so there is nothing to save.',
			},
		},
		blocked: (n: number) =>
			n === 0
				? 'The check of the merged plan did not finish, so it cannot be committed yet. Try again in a moment.'
				: `The merged plan has ${n === 1 ? '1 error' : `${n} errors`}, so it cannot be committed. Fix ${n === 1 ? 'it' : 'them'} in the text first.`,
		saved: 'Saved to the folder.',
		blockedNext: 'When the plan schedules, commit the merge from the Sync panel.',
		review: (n: number) =>
			`The merged plan has ${n === 1 ? 'a warning' : `${n} warnings`} that neither version had.`,
	},
	/** A folder's Save that did not finish. */
	problem: {
		access: 'Allow access to the folder again, then save.',
		failed: 'The folder could not be written. Your text is safe in this browser.',
	},
	/** Download both versions. */
	download: {
		lossy: (files: readonly string[]) =>
			`${files.join(', ')} had bytes that are not UTF-8. Those bytes are replacement characters in the download.`,
		downloaded: (name: string) => `Downloaded ${name}.`,
		failed: 'The download did not work. Your text is unchanged.',
	},
} as const;

function count(n: number): string {
	return n === 1 ? '1 conflict' : `${n} conflicts`;
}
