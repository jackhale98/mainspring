// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the GitHub sheet (phase-4.md 7.3, 10.1, 11.1, 11.2, 18.2, 18.22; T15): signing in (the
 * device flow and "Use a token instead"), picking a repository, a branch and a folder, which plan,
 * and what went wrong, in plain words that name the setting to change on GitHub. Loaded with the
 * sheet (components/storage/GitHubSheet.svelte), never by a first load. What the provider decides
 * about a pasted token (`tokenProblem`) is here too.
 *
 * Notes (T8 review, kept for the copy):
 * - A session-only sign-in ends when the page reloads or the tab closes (it is kept in memory
 *   only), and choosing it for an account kept on this device removes the kept sign-in of that
 *   account (credentials.ts): `signIn.keep` says both.
 * - Signing in with a token writes an empty object, reachable from nothing, to one repository to
 *   check that the token may write (token-sign-in.ts): `signIn.token.probe` says so.
 * - GitHub may not let the page read which permission a refusal needed, nor a pasted token's
 *   expiry (endpoints.ts, contract notes T8): the words for a `permission` failure are generic.
 * - A token, a code or a URL is never in a sentence made here: every problem is data first.
 */
import type { TokenProblem } from './storage/github/auth';
import type { StorageError } from './storage/types';

/** "a/b", "a/b and c/d", "a/b, c/d and 3 more". */
function names(repos: readonly string[]): string {
	if (repos.length <= 1) return repos[0] ?? '';
	if (repos.length === 2) return `${repos[0]} and ${repos[1]}`;
	if (repos.length === 3) return `${repos[0]}, ${repos[1]} and ${repos[2]}`;
	return `${repos[0]}, ${repos[1]} and ${repos.length - 2} more`;
}

/** "plans/demo" or, for the root, "the top folder". */
const folderName = (dir: string): string => (dir === '' ? 'the top folder' : `“${dir}”`);

/** Where GitHub lets a person review and revoke what an app may do (10.1). */
export const GITHUB_APP_SETTINGS = 'https://github.com/settings/apps/authorizations';

/** How long to wait, from a `retryAfterMs`, in words: "a minute", "about 5 minutes". */
function wait(ms: number | null): string {
	if (ms === null || ms <= 90_000) return 'a minute';
	const m = Math.ceil(ms / 60_000);
	return m >= 120 ? 'a couple of hours' : `about ${m} minutes`;
}

/** A failure in words: what happened and, where it helps, what to do. */
function failure(e: StorageError): string {
	switch (e.kind) {
		case 'offline':
			return 'GitHub could not be reached. Check your connection, then try again.';
		case 'auth':
			return 'GitHub did not accept the sign-in. It may have been revoked or may have expired. Sign in again.';
		case 'rate-limited':
			return `GitHub is limiting requests for now. Try again in ${wait(e.retryAfterMs)}.`;
		case 'permission':
			return 'This account cannot change this repository. Check the permission "Contents: Read and write" for it on GitHub.';
		case 'not-found':
			return 'GitHub has no such repository, branch or folder, or this account cannot see it.';
		case 'too-large':
			return 'This repository is too large to list, or the plan is larger than Mainspring takes: at most 200 files, 2 MB per file and 8 MB in all.';
		case 'quota':
			return 'This browser has no room left to keep the plan.';
		case 'unsupported':
			return 'This browser or this build cannot do that.';
		default:
			return 'GitHub did not answer as expected. Your plan is safe in this browser. Try again in a moment.';
	}
}

export const githubStrings = {
	/** What to choose when making a fine-grained token (10.1). */
	tokenPermissions:
		'Make a fine-grained token for the repository with your plan, with "Contents" set to "Read and write". To use its issues too, set "Issues" to "Read and write". GitHub adds "Metadata: Read-only" by itself.',
	/** One sentence per problem (auth.ts `TokenProblem`). */
	tokenProblem(p: TokenProblem): string {
		switch (p.kind) {
			case 'invalid':
				return 'GitHub did not accept this token. Check that it was copied whole and has not expired or been revoked.';
			case 'no-repositories':
				return 'This token cannot reach any repository. On GitHub, edit the token and choose the repository with your plan under "Repository access".';
			case 'read-only':
				return `This token can read ${names(p.repos)} but not change ${p.repos.length === 1 ? 'it' : 'them'}. On GitHub, edit the token and set "Contents" to "Read and write".`;
			case 'not-this-repository':
				return `This token was not given ${p.repo}. On GitHub, edit the token and add it under "Repository access".`;
		}
	},

	/** The sheet's title (the mode). */
	title: {
		open: 'Open from GitHub',
		save: 'Save to GitHub',
		reconnect: 'Reconnect to GitHub',
	},
	buttons: {
		back: 'Back',
		cancel: 'Cancel',
		retry: 'Try again',
		refresh: 'Refresh',
		close: 'Close',
	},

	/** Said at the top of every step while the device is offline (11.x: the chooser says it too). */
	offline:
		'You are offline. GitHub needs a connection, so nothing can be listed, opened or saved until you are back online.',

	failure,

	signIn: {
		heading: 'Sign in',
		/** Back from GitHub, but the plan the sign-in was for is not the one open. */
		otherPlan:
			'You were not signed in, because another plan is open now. Open your plan and try again.',
		/** Under the heading, by mode. */
		lead: {
			open: 'Sign in so that Mainspring can read the plan in a repository and send your changes back to it.',
			save: 'Sign in so that Mainspring can put this plan into a repository and send your changes to it.',
		},
		reconnect: {
			'signed-out': (repo: string, login: string | null) =>
				`GitHub no longer accepts the sign-in${login ? ` of ${login}` : ''}, so ${repo} cannot be reached. Sign in${login ? ` as ${login}` : ' again'} to go on. Your changes are kept in this browser meanwhile.`,
			denied: (repo: string, login: string | null) =>
				`${login ? `The account ${login}` : 'The signed-in account'} cannot reach ${repo} any more. Sign in ${login ? `as ${login} once it has access again` : 'again with the account this plan was opened with, once it has access'}. Your changes are kept in this browser meanwhile.`,
		},
		accounts: {
			heading: 'Signed in on this device',
			loading: 'Reading the accounts on this device…',
			continueAs: (login: string) => `Continue as ${login}`,
			kind: { app: 'Signed in with GitHub', token: 'Token' },
			keep: { device: 'Kept on this device', session: 'This session only' },
			expired: 'Needs signing in again',
			signOut: (login: string) => `Sign out ${login}`,
			signOutNote:
				'Signed out on this device. To take away what the app may do on GitHub, review it in your GitHub settings.',
			reviewApp: 'Review the app on GitHub',
			another: 'Sign in with another account',
			none: 'No account is signed in on this device.',
		},
		choose: {
			heading: 'How do you want to sign in?',
			device: 'Sign in with GitHub',
			deviceHint: 'Mainspring shows a code. You enter it on github.com and approve.',
			webHint: 'You approve on github.com and come straight back here.',
			/** The device flow, where the web flow is the button above. */
			code: 'Sign in with a code instead',
			going: 'Opening GitHub…',
			finishing: 'Finishing the sign-in with GitHub…',
			lost: 'GitHub sent you back, but the sign-in could not be finished here. Try again, or sign in with a code instead.',
			token: 'Use a token instead',
			tokenHint: 'Paste a fine-grained personal access token. Nothing else is needed.',
		},
		device: {
			heading: 'Enter this code on GitHub',
			starting: 'Getting a code from GitHub…',
			steps: [
				'Copy the code.',
				'Open GitHub, and enter the code there.',
				'Approve Mainspring. This page goes on by itself.',
			],
			code: 'Your code',
			copy: 'Copy code',
			copied: 'Copied',
			copyFailed: 'Could not copy. Select the code and copy it by hand.',
			open: 'Open GitHub',
			opensNewTab: 'Opens github.com in a new tab',
			waiting: 'Waiting for you to approve on GitHub…',
			slow: 'GitHub asked to slow down. Still waiting…',
			valid: (minutes: number) =>
				minutes <= 1
					? 'The code works for about a minute more.'
					: `The code works for about ${minutes} more minutes.`,
			cancel: 'Cancel',
			newCode: 'Get a new code',
			expired: 'The code ran out before it was approved.',
			denied: 'GitHub says the sign-in was refused. Nothing was signed in.',
		},
		token: {
			heading: 'Sign in with a token',
			label: 'Fine-grained token',
			hint: 'It is kept on this device and sent only to GitHub, never shown again.',
			hintSession:
				'It is kept in memory for this session only and sent only to GitHub, never shown again.',
			show: 'Show the token',
			/** What the toggle shows (its name is `show`, which contains it). */
			showShort: 'Show',
			probe:
				'To check that the token may write, Mainspring sends one empty object to a repository. Nothing in it is visible anywhere.',
			submit: 'Sign in',
			checking: 'Checking the token…',
			empty: 'Paste the token first.',
			where:
				'Make one under Settings, Developer settings, Personal access tokens, Fine-grained tokens.',
			readOnly: (repos: readonly string[]) =>
				`Signed in. ${names(repos)} can only be read with this token, so ${repos.length === 1 ? 'it is' : 'they are'} not listed as a place to save.`,
		},
		keep: {
			legend: 'Stay signed in',
			device: 'On this device',
			session: 'Only for this session',
			sessionNote:
				'You will sign in again after a reload or when the tab closes. A kept sign-in of this account on this device is removed.',
		},
		/** A sign-in that worked, but not for the account the plan was opened with. */
		otherAccount: (login: string) =>
			`That was ${login}, which is not the account this plan was opened with. Sign in as that account to reconnect.`,
	},

	repos: {
		heading: 'Choose a repository',
		signedInAs: (login: string) => `Signed in as ${login}`,
		switchAccount: 'Switch account',
		filter: 'Filter repositories',
		filterPlaceholder: 'Type part of a name',
		loading: 'Loading your repositories…',
		noMatch: (q: string) => `No repository matches “${q}”.`,
		private: 'Private',
		public: 'Public',
		archived: 'Archived. It cannot be changed.',
		readOnly: 'Read only for this account.',
		/** Links to GitHub, where the app is installed and its repositories are chosen. */
		install: 'Install on GitHub',
		missing: 'Is a repository missing? Mainspring sees only those it is installed on.',
		addMore: 'Choose repositories on GitHub',
		/** No repository the account can use. */
		none: {
			app: 'Mainspring can only use repositories it is installed on, and it is not installed on any you can reach. Install it on GitHub on the repository with your plan; the list is read again when you come back.',
			token:
				'This token cannot reach any repository. On GitHub, edit the token and choose the repository with your plan under "Repository access", then press Refresh.',
		},
		noneWritable:
			'None of these repositories can be changed with this account, so none can hold a plan. Archived repositories and read-only access are listed above.',
	},

	place: {
		heading: 'Choose a branch and a folder',
		repo: 'Repository',
		change: 'Change',
		branch: 'Branch',
		defaultBranch: (name: string) => `${name} (default)`,
		branchLoading: 'Loading branches…',
		folder: 'Folder',
		folderHint: {
			open: 'The folder in the repository that holds the plan. Leave it empty for the top folder.',
			save: 'A folder without plan files, for example plans/kitchen. It is made if it is not there. Leave it empty for the top folder.',
		},
		folderProblem: {
			segments: 'A folder cannot have empty parts, and no backslash.',
			dot: 'A folder cannot contain “.” or “..”.',
			git: 'A folder cannot be called .git.',
			characters: 'A folder cannot have control characters.',
			long: 'This folder path is too long.',
		},
		topFolder: 'Top folder of the repository',
		folders: {
			heading: 'Folders with a plan',
			headingSave: 'Folders that already hold a plan (not available)',
			loading: 'Looking for plans on this branch…',
			none: {
				open: 'No folder on this branch holds a plan file. Type a folder to start one there.',
				save: 'No folder on this branch holds a plan file yet, so any folder is free.',
			},
			plans: (names: readonly string[]) =>
				names.length === 1 ? (names[0] ?? '') : `${names.length} plans: ${names.join(', ')}`,
			failed: 'The folders could not be listed. You can still type the folder.',
		},
		taken:
			'This folder already holds plan files, so a new plan cannot go into it. Choose another folder.',
		open: 'Open',
		save: 'Save here',
		opening: 'Opening the plan…',
		saving: 'Saving the plan…',
	},

	plan: {
		title: 'Which plan?',
		text: (where: string, n: number) =>
			`“${where}” holds ${n} plans. Which one do you want to open?`,
		cancel: 'Back',
	},

	/** What the folder step says when something is wrong. */
	problem: {
		exists: (files: readonly string[]) =>
			files.length === 1
				? `That folder already holds the plan file ${files[0] ?? ''}. Choose another folder: nothing is overwritten.`
				: `That folder already holds ${files.length} plan files, ${files[0] ?? ''} among them. Choose another folder: nothing is overwritten.`,
		noPlan: (where: string) => `${folderName(where)} holds no plan file (.tjp).`,
		newPlanHere: 'New plan here',
		newPlanHint: 'Starts an empty plan and saves it into this folder.',
		empty:
			'This repository has no commits yet. GitHub only accepts a first commit from its own web page or git: make one there (a README will do), then press Try again.',
		signedOut: 'GitHub no longer accepts the sign-in. Sign in again.',
		denied:
			'This account cannot reach this repository (any more). Change the repository, or sign in with an account that can.',
		newPlan: (error: StorageError | null) =>
			`The new plan was made in this browser, but it could not be saved to GitHub${error ? ` (${failure(error)})` : ''}. Use Save to GitHub… from the plan menu to try again.`,
	},

	/** Said in the toasts' line when the sheet has done its work. */
	opened: (repo: string, branch: string, dir: string) =>
		`Opened ${folderName(dir)} of ${repo} on ${branch}.`,
	savedTo: (repo: string, branch: string, dir: string) =>
		`Saved the plan to ${folderName(dir)} of ${repo} on ${branch}. Later changes are sent with Commit.`,
	reconnected: 'Signed in again.',
	/** The commit that puts a new plan into a repository (a message on GitHub: English only). */
	addCommit: (where: string) => `Add plan ${where} (Mainspring)`,
	sameNameSave: (a: string, b: string) =>
		`${a} and ${b} differ only in capital letters, which macOS and Windows treat as one file, so the plan was not saved to GitHub.`,
} as const;
