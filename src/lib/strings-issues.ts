// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of Issues (phase-5.md, release 2; ADR-0021): loaded with it, never with the first screen. */
import type { StorageError } from './storage/types';

const names = (logins: readonly string[]): string =>
	logins.length < 2 ? (logins[0] ?? '') : `${logins.slice(0, -1).join(', ')} and ${logins.at(-1)}`;

export const issueStrings = {
	layout: 'Show issues as',
	layouts: { list: 'List', board: 'Board' },
	/** The phone's one button: what a press does. */
	toBoard: 'Show as a board',
	toList: 'Show as a list',
	who: 'Whose issues',
	everyone: 'Everyone',
	unassigned: 'Nobody yet',
	me: (login: string) => `${login} (you)`,
	loading: 'Loading issues…',
	refresh: 'Load the issues again',
	refreshing: 'Loading…',
	/** When the list was last read from GitHub. */
	asOf: (when: string) => `As of ${when}`,
	none: 'No issues yet. Add the first one above.',
	noneReadOnly: 'No issues yet.',
	noMatch: (login: string | null) =>
		login === null ? 'Every issue has someone.' : `${login} has no issues here.`,
	/** Under a list that stopped at the most it reads. */
	more: (n: number) => `Showing the ${n} open issues that changed last.`,
	allClosed: 'All closed issues on GitHub',
	new: {
		open: 'New issue',
		title: 'What needs doing?',
		add: 'Add',
		close: 'Close',
		assign: 'Assign to',
		nobody: 'Nobody',
		public: 'This repository is public, so anyone can read its issues.',
	},
	actionsFor: (title: string) => `Actions for ${title}`,
	number: (n: number) => `#${n}`,
	updated: (when: string) => `Changed ${when}`,
	assigned: 'Assigned to',
	addPerson: 'Add a person…',
	nobodyYet: 'Nobody is assigned',
	remove: (login: string) => `Take ${login} off this issue`,
	rename: 'Rename',
	title: 'Title',
	addText: 'Add text',
	text: 'Text',
	save: 'Save',
	cancel: 'Cancel',
	onGitHub: 'Open on GitHub',
	/** An issue and the plan (release 3). */
	plan: {
		add: 'Add to plan',
		/** The mark on a card, and the heading of its tasks. */
		linked: 'In plan',
		/** The form. */
		size: 'Size',
		unit: 'Unit of the size',
		units: { h: 'hours', d: 'days', w: 'weeks' },
		sizeHint: 'Write a number above 0, such as 1.5.',
		where: 'Where',
		top: 'Top level',
		person: 'Person',
		nobody: 'Nobody yet',
		/** What the size means while nobody is chosen. */
		nobodyHint: 'With nobody on it, the size is the working time it takes.',
		/** The people the group gives every task in it; `also` when somebody is chosen too. */
		already: (who: string, group: string, also: boolean, many: boolean) =>
			`${who} ${many ? 'are' : 'is'} ${also ? 'also ' : ''}on it, as on every task in ${group}.`,
		sizeSmall: (minutes: number) =>
			`Too short: this plan counts in steps of ${minutes === 60 ? 'an hour' : `${minutes} minutes`}.`,
		from: 'Not before',
		fromRange: 'Choose a day inside the project.',
		fromHint: 'Without a date it is planned in the first free time since the project started.',
		name: 'Name in the plan',
		nameHint: 'The plan’s text cannot hold “${” or “$(” in a name.',
		remember: (login: string, person: string) => `Remember that ${login} on GitHub is ${person}`,
		save: 'Add',
		added: (task: string) => `Added ${task} to the plan`,
		remembered: (person: string, login: string) => `${person} is ${login} on GitHub`,
		/** The link to a task: its name, and how far it is. */
		open: (task: string) => `Open ${task}`,
		done: (n: number) => `${n}%`,
		/** The two disagree: said, and neither is changed. */
		closed: (n: number, percent: number) => `Issue #${n} is closed; the task is at ${percent}%.`,
		stillOpen: (n: number) => `The task is done; issue #${n} is still open.`,
	},
	/** Said beside the controls that cannot work now. */
	needsConnection: 'Changes need a connection to GitHub.',
	offline: (when: string | null) =>
		when === null
			? 'You are offline, and the issues have not been loaded in this browser yet.'
			: `You are offline. These are the issues as of ${when}.`,
	/** GitHub took the change but not the people: it does so without a word. */
	dropped: (logins: readonly string[]) =>
		`GitHub did not assign ${names(logins)}. Only people with access to the repository can be assigned.`,
	/** Before the sentence that says why. */
	failed: {
		create: 'The issue was not added.',
		/** GitHub may have made it before the answer was lost. */
		createUnsure: 'GitHub did not confirm the new issue. Check the list before you add it again.',
		update: (n: number) => `Issue #${n} was not changed.`,
		/** The answer was lost: the list, loaded again, shows how it is. */
		unsure: (n: number) =>
			`GitHub did not confirm the change to issue #${n}. The list shows how it is now.`,
		/** Someone else wrote one since the list was loaded. */
		taken: (n: number) => `Issue #${n} has a text by now, so yours was not added.`,
	},
	off: 'Issues are turned off for this repository. An owner can turn them on in its settings on GitHub.',
	permission: {
		app: 'Mainspring may not read the issues of this repository yet. On GitHub, open Mainspring under your installed apps and accept the “Issues” permission.',
		token:
			'Your token may not read the issues of this repository. On GitHub, edit the token and set “Issues” to “Read and write”.',
		safe: 'Opening and saving the plan works as before.',
		open: 'Open the settings on GitHub',
	},
	signIn: 'Sign in again',
	retry: 'Try again',
	/** Why a request failed. */
	why(e: StorageError): string {
		switch (e.kind) {
			case 'offline':
				return 'GitHub could not be reached. Check your connection.';
			case 'auth':
				return 'You are signed out of GitHub.';
			case 'permission':
				return 'You need write access to this repository on GitHub.';
			case 'rate-limited':
				return 'GitHub is limiting requests for now. Try again in a few minutes.';
			case 'not-found':
				return 'GitHub does not have it any more, or your account cannot see it.';
			default:
				return 'GitHub did not answer as expected. Try again in a moment.';
		}
	},
};
