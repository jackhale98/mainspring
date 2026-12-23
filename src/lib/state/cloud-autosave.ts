// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Whether plans in OneDrive and Dropbox save themselves (ADR-0028 #6, phase-5.md release 8): on until
 * the person turns it off, then off for every such plan (one preference of this browser, as
 * folder-autosave.ts is for folders). Kept in the UI preferences (state/storage.ts); where they are
 * missing or blocked it is on, as for someone who never touched the switch.
 */
import { readPref, writePref, type PrefStorage } from './storage';

export const CLOUD_AUTOSAVE_KEY = 'mainspring.cloud-autosave';

export function readCloudAutoSave(prefs: PrefStorage | null): boolean {
	return readPref(prefs, CLOUD_AUTOSAVE_KEY) !== '0';
}

export function writeCloudAutoSave(prefs: PrefStorage | null, on: boolean): void {
	writePref(prefs, CLOUD_AUTOSAVE_KEY, on ? '1' : '0');
}
