// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * When the update's Reload asks first (ADR-0012 #5 and its amendment; phase-4.md 9.1). A module of
 * its own, so a first load has it without the update flow (pwa-update.ts, a lazy chunk's).
 */
import { strings } from '../strings';
import type { SyncController } from '../sync/types';

/** Why a reload asks first, or null when nothing would be lost or cut short. */
export type ReloadQuestion = 'unsaved' | 'saving' | 'conflict';

export interface ReloadRisk {
	/** Changes are only in this tab (the store refused them): a reload loses them. */
	readonly unkept: boolean;
	/** A Save to… is writing files now. */
	readonly saving: boolean;
	/** The plan's sync controller (T7): `working` while a save, commit, pull or check runs. */
	readonly sync: Pick<SyncController, 'status'> | null;
	/** The conflict view is open (T16). */
	readonly conflictViewOpen: boolean;
}

/**
 * Stored plans survive a reload (ADR-0012 amendment), so the update's Reload asks first only when
 * work would be lost (`unsaved`), while a save or commit is in flight (`saving`), or while the
 * conflict view is open (`conflict`).
 */
export function reloadQuestion(r: ReloadRisk): ReloadQuestion | null {
	if (r.unkept) return 'unsaved';
	if (r.saving || r.sync?.status.kind === 'working') return 'saving';
	if (r.conflictViewOpen) return 'conflict';
	return null;
}

/** What a reload asks, in words (strings.ts `update`). */
export function reloadQuestionText(q: ReloadQuestion): string {
	return q === 'unsaved'
		? strings.update.confirmReload
		: q === 'saving'
			? strings.update.confirmSaving
			: strings.update.confirmConflict;
}
