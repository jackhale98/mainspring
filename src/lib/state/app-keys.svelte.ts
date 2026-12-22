// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Whether this browser uses the app's letter shortcuts (keys.ts), and whether their list is open.
 * One object for the page: the shell listens for the keys, a button's tooltip names its own
 * (`hint`), and the list (components/app/ShortcutsSheet.svelte) turns the letters on and off.
 */
import { APP_KEYS, readLetterKeys, writeLetterKeys, type AppCommand } from './keys';
import { browserStorage } from './storage';

class AppKeys {
	#on = $state(readLetterKeys(browserStorage()));
	/** A phone has no letters, so no tooltip names one (the shell says so). */
	phone = $state(false);
	/** The list of shortcuts is open. */
	listOpen = $state(false);

	get on(): boolean {
		return this.#on;
	}
	set on(on: boolean) {
		this.#on = on;
		writeLetterKeys(browserStorage(), on);
	}
	/** " (G then W)" after a button's name in its tooltip; nothing while the letters are off. */
	hint(command: AppCommand): string {
		return this.#on && !this.phone ? ` (${APP_KEYS[command].join(' then ')})` : '';
	}
}

export const appKeys = new AppKeys();
