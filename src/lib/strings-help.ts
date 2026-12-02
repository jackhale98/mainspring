// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The words around a help page (phase-4.md T25): what the static page adds to the Markdown in
 * docs/help/, which is the page's own text. Used at build time by src/pages/help/ only; it never
 * reaches a script.
 */
export const helpStrings = {
	/** The browser tab title is `<page title> · <this>`. */
	titleSuffix: 'Mainspring help',
	description:
		'Where Mainspring keeps your plans: in this browser, in a folder on your computer or in a GitHub repository. Offline use, what the browser may clear, and how to keep a copy.',
	nav: {
		home: 'Mainspring home',
		openApp: 'Open app',
	},
	/** The accessible name of the page's text. */
	articleLabel: 'Help page',
} as const;
