// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The divider between the resource table and the lanes (phase-3.md 9.2, ADR-0008 #3, ADR-0025): the
 * table's share of the Resources view's width, kept per plan in `localStorage` as a UI preference
 * (never plan text). Anything missing or out of range falls back to the default, so a value written
 * by another version, or by hand, never breaks the view. Blocked or full storage means "the default".
 */

/** What the preference needs of `localStorage` (state/storage.ts's `PrefStorage`, repeated). */
export interface PrefStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

/**
 * `localStorage` when it can be reached, else null; and guarded reads and writes: a failure means
 * "the default". These repeat the few lines of state/storage.ts on purpose: this module is read by a
 * lazy chunk only, and importing the shared one made the bundler cut it out of the first load's chunk
 * as a chunk of its own (phase-3.md 23.1).
 */
export function browserStorage(): PrefStorage | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

function readPref(storage: PrefStorage | null, key: string): string | null {
	try {
		return storage?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

function writePref(storage: PrefStorage | null, key: string, value: string): void {
	try {
		storage?.setItem(key, value);
	} catch {
		// Storage full or blocked: the preference lasts until the page closes.
	}
}

/** The table's own width until the divider is moved: the name and the hours, px. */
export const TABLE_WIDTH = 300;
/** Less than this and most names are cut, px. */
export const TABLE_WIDTH_MIN = 200;
/** Neither side can be dragged shut: the lanes keep 30% and the names an eighth. */
export const TABLE_RATIO_LIMITS = { min: 0.12, max: 0.7 } as const;

export const tableRatioKey = (plan: string): string => `mainspring.resources.table.${plan}`;

const clampRatio = (value: number): number =>
	Math.min(TABLE_RATIO_LIMITS.max, Math.max(TABLE_RATIO_LIMITS.min, value));

/** The ratio a stored string holds; null when the divider was never moved (`tableWidth`'s default). */
export function parseRatio(raw: string | null): number | null {
	if (raw === null || raw.trim() === '') return null;
	const n = Number(raw);
	return Number.isFinite(n) ? clampRatio(n) : null;
}

/**
 * How wide the table is in a view `view` px wide, whole px: the share the divider was left at, or
 * the default, which stays the same while a panel beside the view opens and closes. A narrow view
 * keeps at least `TABLE_WIDTH_MIN` for the names, but never more than the greatest share.
 */
export function tableWidth(ratio: number | null, view: number): number {
	const most = view * (ratio === null ? 0.45 : TABLE_RATIO_LIMITS.max);
	const want = ratio === null ? TABLE_WIDTH : Math.max(TABLE_WIDTH_MIN, clampRatio(ratio) * view);
	return Math.round(Math.min(want, most));
}

export const readRatio = (storage: PrefStorage | null, plan: string): number | null =>
	parseRatio(readPref(storage, tableRatioKey(plan)));

export const writeRatio = (storage: PrefStorage | null, plan: string, value: number): void =>
	writePref(storage, tableRatioKey(plan), String(Math.round(clampRatio(value) * 1000) / 1000));
