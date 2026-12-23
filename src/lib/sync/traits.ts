// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What differs between the places a plan can be kept at (ADR-0028 #1): the sync controller, the panel and
 * the save key ask this table, not which service it is. OneDrive and Dropbox are one behaviour.
 *
 * What the cloud's row means (T35 is its implementation; phase-5.md "How the sync works"):
 * - **No commits.** Nothing waits in the queue: what is not sent yet is the difference from the base, as for
 *   a folder. It is written by `provider.write`, on the base's revision, four rounds at most.
 * - **It is a network place.** Offline, busy or signed out, the changes wait (`queued`, counted in files) and
 *   go out by themselves; `synced` is only said when nothing waits.
 * - **It saves by itself** `SAVE_AFTER_MS` after the last change, every `SAVE_AT_LEAST_MS` while typing goes
 *   on, and when the page is hidden, unless the person turned that off (`Location.autoSave`).
 * - **What it does not send by itself:** a version with engine errors that the base did not have
 *   (`blocked`; `save({ anyway })` sends it after the question), and a merge until it schedules (never
 *   with `anyway`). New warnings of a merge do not hold it.
 * - **It looks for other people's changes** on opening, on return, when online again, before each save and
 *   on a timer: every `checkEveryMs`, or `IDLE_CHECK_MS` after `IDLE_AFTER_MS` without input, never while
 *   the page is hidden, each time up to a tenth earlier or later. A check that finds nothing shows nothing.
 */
import type { Location } from '../storage/types';

export interface PlaceTraits {
	/** A save is a commit with a message, and commits wait in a queue. */
	readonly commits: boolean;
	/** Reached over the network: it can be offline, busy or signed out. */
	readonly network: boolean;
	/** A merge is checked before it is sent: it must schedule. */
	readonly checksMerge: boolean;
	/** Whether changes are sent without a tap: never, when the person turned it on, or unless turned off. */
	readonly autoSave: 'never' | 'opt-in' | 'on';
	/** How often to look for other people's changes while the page is in use; null: only on return. */
	readonly checkEveryMs: number | null;
}

export const SAVE_AFTER_MS = 5_000;
export const SAVE_AT_LEAST_MS = 60_000;
export const IDLE_AFTER_MS = 5 * 60_000;
export const IDLE_CHECK_MS = 2 * 60_000;

const CLOUD: PlaceTraits = {
	commits: false,
	network: true,
	checksMerge: true,
	autoSave: 'on',
	checkEveryMs: 30_000,
};

const TRAITS: Readonly<Record<Location['kind'], PlaceTraits>> = {
	browser: {
		commits: false,
		network: false,
		checksMerge: false,
		autoSave: 'never',
		checkEveryMs: null,
	},
	folder: {
		commits: false,
		network: false,
		checksMerge: false,
		autoSave: 'opt-in',
		checkEveryMs: null,
	},
	github: {
		commits: true,
		network: true,
		checksMerge: true,
		autoSave: 'never',
		checkEveryMs: null,
	},
	onedrive: CLOUD,
	dropbox: CLOUD,
};

export const traitsOf = (kind: Location['kind']): PlaceTraits => TRAITS[kind];

/** Whether a plan at `loc` sends its changes by itself. */
export function savesItself(loc: Location): boolean {
	const how = traitsOf(loc.kind).autoSave;
	const said = 'autoSave' in loc ? loc.autoSave : undefined;
	return how === 'on' ? said !== false : how === 'opt-in' && said === true;
}
