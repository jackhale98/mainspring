// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The copy of the one install hint under the top bar (phase-4.md 9.2, 18.21; T17), a lazy module of
 * its own and small, since a visit after plans were kept loads it and Settings' copy (strings-settings.ts)
 * only loads when Settings opens.
 */
export const installHintStrings = {
	label: 'Install Mainspring',
	button: 'Install app',
	text: {
		button: 'Install Mainspring to open it like an app, with or without a connection.',
		ios: 'Add Mainspring to your Home Screen to open it like an app.',
	},
	steps: 'Show the steps',
	dismiss: 'Not now',
} as const;
