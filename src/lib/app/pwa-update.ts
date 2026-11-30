// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The update flow of the service worker as a pure state machine, and when a reload asks first
 * (phase-4.md 9.1; ADR-0012 #5, #6 and its amendment; ADR-0020 #4). pwa-register.ts feeds it the
 * browser's events and carries out its effects.
 *
 * - A new service worker that installed while another controls the page **waits**
 *   (`waiting`): `updateWaiting` is true and "New version · Reload" shows.
 * - Reload sends `skip-waiting` to it (`activating`), then reloads on `controllerchange`, or after
 *   a timeout if that never comes.
 * - A controller that changes without this page asking (another tab activated the new worker)
 *   leaves this page on the old build: `stale`, and Reload reloads plainly. The first worker
 *   claiming a page that had none is not an update.
 * - With nothing waiting, Reload is the plain reload of ADR-0012 (`fallback`): when the version
 *   check said a newer build is deployed, the service worker is unregistered first, so the reload
 *   reaches the network instead of the cached shell (pwa-register.ts).
 */
import type { SyncController } from '../sync/types';

export type UpdatePhase = 'current' | 'waiting' | 'activating' | 'stale';

export type UpdateEvent =
	/** An installed worker waits while another controls the page. */
	| { readonly type: 'waiting' }
	/** The waiting worker went away without taking over (replaced or failed). */
	| { readonly type: 'gone' }
	/** The user pressed Reload (after any question). */
	| { readonly type: 'reload' }
	/** `controllerchange`; `had`: the page had a controller before. */
	| { readonly type: 'controller'; readonly had: boolean }
	/** No `controllerchange` came in time after `skip-waiting`. */
	| { readonly type: 'timeout' };

export type UpdateEffect = 'none' | 'skip-waiting' | 'reload' | 'fallback';

export interface UpdateStep {
	readonly phase: UpdatePhase;
	readonly effect: UpdateEffect;
}

const stay = (phase: UpdatePhase): UpdateStep => ({ phase, effect: 'none' });

export function updateStep(phase: UpdatePhase, e: UpdateEvent): UpdateStep {
	switch (e.type) {
		case 'waiting':
			return phase === 'current' ? stay('waiting') : stay(phase);
		case 'gone':
			return phase === 'waiting' ? stay('current') : stay(phase);
		case 'reload':
			if (phase === 'waiting') return { phase: 'activating', effect: 'skip-waiting' };
			if (phase === 'activating') return stay(phase);
			return { phase, effect: phase === 'stale' ? 'reload' : 'fallback' };
		case 'controller':
			if (phase === 'activating') return { phase, effect: 'reload' };
			return e.had ? stay('stale') : stay(phase);
		case 'timeout':
			return phase === 'activating' ? { phase, effect: 'reload' } : stay(phase);
	}
}

/** Whether "New version · Reload" shows for this phase (`PwaState.updateWaiting`). */
export function updatePending(phase: UpdatePhase): boolean {
	return phase !== 'current';
}

/** Why a reload asks first, or null when nothing would be lost or cut short. */
export type ReloadQuestion = 'unsaved' | 'saving' | 'conflict';

export interface ReloadRisk {
	/** Changes are only in this tab (the store refused them): a reload loses them. */
	readonly dirty: boolean;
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
	if (r.dirty) return 'unsaved';
	if (r.saving || r.sync?.status.kind === 'working') return 'saving';
	if (r.conflictViewOpen) return 'conflict';
	return null;
}
