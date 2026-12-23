// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the Settings sheet (phase-4.md 9.1, 9.2, 9.4, 11.1, 11.2, 18.6,
 * 18.21; T17), a lazy module: it loads with the sheet and never with a first load. The words for the
 * update line (`strings.update`: "Check for updates", "Reload", "Up to date") and the GitHub
 * accounts (`strings-github.ts`, T15) are those modules', so a sentence is said in one place.
 */
export const settingsStrings = {
	title: 'Settings',
	/** Settings on a desktop and a tablet (ADR-0025 #5): its two parts, and the names and values of its rows. */
	plan: 'This plan',
	browser: 'In this browser',
	row: {
		dates: 'Name and dates',
		now: 'Status date',
		baseline: 'Baselines',
		scenarios: 'Scenarios',
		hours: 'Working hours',
		timezone: 'Time zone',
		format: 'Time format and currency',
		checks: 'Plan checks',
		theme: 'Appearance',
		editor: 'Text size',
		move: 'When you move a task',
		github: 'GitHub accounts',
		keys: 'Keyboard shortcuts',
		folder: 'Folder plans',
		offline: 'Offline',
		storage: 'Storage',
		install: 'Install the app',
		updates: 'Updates',
		engine: 'TaskJuggler',
	},
	short: {
		offline: { ready: 'Ready', preparing: 'Getting ready…', failed: 'Not yet' },
		used: (used: string) => `${used} used`,
		auto: 'Save automatically',
		byHand: 'Save by hand',
		noAccount: 'None',
		checksOn: 'All on',
		checksSome: (on: number, all: number) => `${on} of ${all} on`,
		letters: 'Letters on',
		noLetters: 'Letters off',
	},

	offline: {
		heading: 'Offline',
		ready: 'Ready to work offline',
		preparing: 'Getting ready…',
		failed: 'Not available offline yet',
		hint: {
			ready:
				'Once you have opened Mainspring online, the app and the scheduling engine are kept on this device, so it opens and schedules without a connection.',
			preparing:
				'Mainspring is keeping the app and the scheduling engine on this device. This takes a moment the first time.',
			failed: 'Mainspring could not keep the app on this device. It tries again later.',
		},
	},

	editor: {
		heading: 'Text editor',
		size: 'Text size',
		sizes: {
			small: 'Small',
			standard: 'Standard',
			large: 'Large',
			larger: 'Larger',
			largest: 'Largest',
		},
		sample: 'effort 5d',
		hint: 'For this browser. The rest of the app follows your browser’s own text size.',
	},

	storage: {
		heading: 'Storage',
		persistence: 'Persistence',
		persistent: 'Persistent',
		notPersistent: 'Not persistent',
		unknown: 'Not known',
		persistentHint: 'This browser keeps what Mainspring stores here until you clear it yourself.',
		notPersistentHint:
			'The browser may clear what Mainspring stores here when the device runs low on space. Safari can also clear it after about seven days of use without a visit. Plans saved to a folder or GitHub are not affected.',
		unknownHint:
			'The browser has not said whether it keeps this storage. Saving a plan, or installing the app, asks it to.',
		used: 'Used',
		usage: (used: string, quota: string) => `${used} of ${quota}`,
		usageUnknown: 'This browser cannot say how much room is used.',
		kept: 'Plans open in this browser are kept in this browser, on this device. A plan in a folder is saved as files in that folder, and a GitHub plan lives in its repository; changes not yet sent wait here. A copy saved to a folder or GitHub, or exported, does not depend on this browser.',
		/** A link to the help page; it opens in a new tab, and the label says so for a screen reader. */
		help: 'Where your plans live',
		helpNewTab: 'Opens in a new tab',
		/** The page's path under the site's base (src/pages/help/where-your-plans-live.astro). */
		helpPath: 'help/where-your-plans-live/',
	},

	install: {
		heading: 'Install',
		button: 'Install app',
		buttonHint: 'Opens in its own window and starts from your home screen or app list.',
		dismissed: 'Installing was cancelled. You can install from your browser’s menu.',
		unavailable: 'The browser cannot install the app right now. Try its menu instead.',
		iosTitle: 'Add Mainspring to your Home Screen',
		iosSteps: [
			'Tap the Share button, the square with an arrow pointing up. In Safari it is in the toolbar; in other browsers it may be in the menu behind “…”.',
			'Scroll down and tap “Add to Home Screen”.',
			'Tap “Add”.',
		],
		iosNote:
			'A Home Screen app keeps its own plans, apart from this browser’s. Save a plan to GitHub or export it first to take it there.',
	},

	updates: {
		heading: 'Updates',
		version: 'Version',
		note: 'Reload opens the newest version. What you changed is kept first.',
	},

	folder: {
		heading: 'Folder plans',
		autoSave: 'Save to the folder automatically',
		autoSaveHint:
			'A moment after each change, a plan in a folder is saved to that folder without pressing Save. Off until you turn it on, for every plan in a folder.',
	},

	github: {
		heading: 'GitHub',
		none: 'No account is signed in on this device.',
		signOut: 'Sign out',
		noneHint: 'Sign in from Open from GitHub… or Save to GitHub… in the plan menu.',
		signOutHint:
			'Signing out removes the sign-in from this device. A GitHub plan then asks you to sign in again before it can send changes.',
	},
} as const;
