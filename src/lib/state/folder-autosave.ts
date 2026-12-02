// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The folder plans' "Save to the folder automatically" setting (phase-4.md 18.6; T17): off until the
 * person turns it on in Settings, then on for every plan in a folder (one preference of this
 * browser, not one per plan; a stored plan's `Location.autoSave` is what the controller holds
 * while it runs). Kept in the UI preferences (state/storage.ts), which can be missing or blocked: a
 * failed read is "off", the safe side, since nothing then writes to a folder unasked.
 */
import { readPref, writePref, type PrefStorage } from './storage';

export const FOLDER_AUTOSAVE_KEY = 'mainspring.folder-autosave';

/** Whether folder plans save themselves; false when the preference was never set. */
export function readFolderAutoSave(prefs: PrefStorage | null): boolean {
	return readPref(prefs, FOLDER_AUTOSAVE_KEY) === '1';
}

export function writeFolderAutoSave(prefs: PrefStorage | null, on: boolean): void {
	writePref(prefs, FOLDER_AUTOSAVE_KEY, on ? '1' : '0');
}
