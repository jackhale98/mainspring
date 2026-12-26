// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The app's own single-key shortcuts on a desktop and a tablet (ADR-0025 #10): `G` and then a
 * letter goes to a view, Health or Settings; `N` adds, `/` filters, `D` opens or closes the details
 * and `?` lists them all. This is pure: the shell listens (App.svelte) and does what is asked.
 *
 * They never take a key from anything else. A press in a field, the editor, a menu or a dialog is
 * the field's, a press with Ctrl, Cmd or Alt is another shortcut's, and one a focused list has used
 * (`defaultPrevented`) is the list's. The one exception is the letter after `G`, which the shell
 * offers here before the list sees it (`second`), or "G then L" would start the Gantt's link mode.
 *
 * Letters alone can be turned off (WCAG 2.1.4, for a person who dictates): the choice is a
 * convenience of this browser, not of the plan.
 */
import type { View } from './selection.svelte';
import { readPref, writePref, type PrefStorage } from './storage';
import type { KeyLike } from './shortcuts';

/** Costs has no letters: it is in the bar only while the plan has costs. */
export type AppCommand =
	Exclude<View, 'costs'> | 'health' | 'settings' | 'add' | 'filter' | 'details' | 'help';

/** What a person reads: the keys in the order they are pressed. */
export const APP_KEYS: Readonly<Record<AppCommand, readonly string[]>> = {
	gantt: ['G', 'G'],
	work: ['G', 'W'],
	workload: ['G', 'L'],
	resources: ['G', 'P'],
	calendar: ['G', 'C'],
	reports: ['G', 'R'],
	health: ['G', 'H'],
	settings: ['G', 'S'],
	add: ['N'],
	filter: ['/'],
	details: ['D'],
	help: ['?'],
};

/** How long the letter after `G` is waited for. */
export const SECOND_MS = 1500;

const commands = Object.entries(APP_KEYS) as [AppCommand, readonly string[]][];
const find = (keys: readonly string[]): AppCommand | null =>
	commands.find(([, k]) => k.length === keys.length && k.every((x, i) => x === keys[i]))?.[0] ??
	null;

export interface AppKeyEvent extends KeyLike {
	readonly repeat?: boolean;
	readonly defaultPrevented?: boolean;
	readonly target?: EventTarget | null;
}

/** Whether a press at `target` is somebody else's: a field, the editor, a menu, a small dialog. A radio and
 *  a check box use the arrows and Space only, so a letter on one is the app's; and so it is in a sheet that
 *  is not modal (the details on a tablet). Under a modal one the shell takes no letter at all. */
export function takesKeys(target: EventTarget | null | undefined): boolean {
	return (
		target instanceof Element &&
		target.closest(
			'input:not([type="radio"], [type="checkbox"]), textarea, select, [role="dialog"], [role="menu"], [role="listbox"], [popover], [contenteditable]:not([contenteditable="false"])',
		) !== null
	);
}

/** The key of a press without a modifier, as `APP_KEYS` writes it; null when it is another shortcut's. */
function plain(e: AppKeyEvent): string | null {
	if (e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return null;
	// `/` and `?` need Shift on some keyboards; a letter with Shift is another key.
	if (/^[a-z]$/i.test(e.key)) return e.shiftKey ? null : e.key.toUpperCase();
	return e.key;
}

export class KeySequence {
	#until = 0;
	readonly #now: () => number;

	constructor(now: () => number = () => performance.now()) {
		this.#now = now;
	}

	/** The letter after `G`: asked before the press reaches the list that has the focus. */
	second(e: AppKeyEvent): AppCommand | null {
		const waiting = this.#now() < this.#until;
		// Shift, Ctrl and the like on their own way to a key do not end the wait.
		if (waiting && /^(Shift|Control|Alt|Meta)$/.test(e.key)) return null;
		this.#until = 0;
		if (!waiting || takesKeys(e.target)) return null;
		const key = plain(e);
		return key === null ? null : find(['G', key]);
	}

	/** A press nothing else has used. */
	first(e: AppKeyEvent): AppCommand | null {
		if (e.defaultPrevented || takesKeys(e.target)) return null;
		const key = plain(e);
		if (key === 'G') this.#until = this.#now() + SECOND_MS;
		return key === null ? null : find([key]);
	}
}

const PREF = 'mainspring.letter-keys';

/** On unless this browser has turned them off. */
export function readLetterKeys(storage: PrefStorage | null): boolean {
	return readPref(storage, PREF) !== 'off';
}

export function writeLetterKeys(storage: PrefStorage | null, on: boolean): void {
	writePref(storage, PREF, on ? 'on' : 'off');
}
