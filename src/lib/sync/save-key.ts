// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What Ctrl or Cmd+S does (phase-4.md 11.1, 18.6; T14 part two): saves a folder, opens the Commit
 * sheet for GitHub, and otherwise says where the plan is by opening the Sync panel (a plan only in
 * this browser, a sample, a read-only tab, and every state that needs the person first). Fetched
 * by the status control on the first press; never by a first load.
 *
 * A folder's Save writes at once (18.9: never blocked); a `confirm` for files with invalid bytes
 * is asked through the app's own question (`lossyQuestion`, 18.11), and the tap's other outcomes
 * are the status control's to show. The caller has already stopped the browser's own Save.
 */
import type { AppState } from '../state/app.svelte';
import type { Location } from '../storage/types';
import { syncStrings } from '../strings-sync';
import { resultNote } from './panel';
import { locationOf, statusOf, type Shown } from './shown';
import { traitsOf } from './traits';
import type { SyncOutcome } from './types';

export type SaveKeyPlan = 'ignore' | 'panel' | 'save' | 'commit';

/** What the key does in `s` at `place` (module comment). */
export function planFor(s: Shown, place: Location['kind'], hasController: boolean): SaveKeyPlan {
	if (place === 'browser' || !hasController) return 'panel';
	switch (s.kind) {
		case 'working':
			return 'ignore';
		case 'sample':
		case 'browser-only':
		case 'past':
		case 'read-only':
		case 'conflict':
		case 'needs-access':
		case 'blocked':
			return 'panel';
		case 'failed':
			return s.where === 'store' ? 'panel' : traitsOf(place).commits ? 'commit' : 'save';
		case 'saved':
		case 'changes':
		case 'queued':
		case 'review':
			return traitsOf(place).commits ? 'commit' : 'save';
	}
}

/** The seam to the control: how to open the panel. */
export interface SaveKeyHost {
	openPanel(): void;
}

/** Runs the key; resolves when what it started has finished. */
export async function saveKey(app: AppState, host: SaveKeyHost): Promise<SaveKeyPlan> {
	const place = locationOf(app).kind;
	const plan = app.commitOpen ? 'ignore' : planFor(statusOf(app), place, app.sync !== null);
	if (plan === 'panel') host.openPanel();
	else if (plan === 'commit') app.commitOpen = true;
	else if (plan === 'save') await saveByKey(app, host);
	return plan;
}

/**
 * A folder's Save: asks about invalid bytes (`lossyQuestion`, 18.11) and answers with the outcome
 * of the write; null when the person said no or there is no controller.
 */
export async function saveFolder(app: AppState): Promise<SyncOutcome | null> {
	const c = app.sync;
	if (!c) return null;
	const o = await c.save();
	// Errors are the panel's to show (OneDrive and Dropbox): this question is about bytes only.
	if (o.kind !== 'confirm' || o.errors.length > 0 || o.lossy.length === 0) return o;
	const files = o.lossy;
	const ok = await new Promise<boolean>((resolve) => {
		app.lossyQuestion = {
			files,
			what: 'save',
			answer: (yes) => {
				app.lossyQuestion = null;
				resolve(yes);
			},
		};
	});
	return ok ? c.save({ anyway: true }) : null;
}

/** What the key says when nothing on screen shows it: a note for a Save, the panel for a problem. */
async function saveByKey(app: AppState, host: SaveKeyHost): Promise<void> {
	const o = await saveFolder(app);
	if (o === null) return;
	if (o.kind === 'synced') {
		if (o.pushed > 0) app.edits?.say(syncStrings.result.saved);
		return;
	}
	const panel = ['conflict', 'needs-access', 'failed', 'blocked', 'confirm'];
	if (panel.includes(o.kind)) {
		host.openPanel();
		return;
	}
	const note = resultNote(o, 'folder', 'save');
	if (note !== null) app.edits?.say(note);
}
