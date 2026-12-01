// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The update flow of the service worker as a pure state machine (phase-4.md 9.1; ADR-0012 #6 and
 * its amendment; ADR-0020 #4). pwa-register.ts feeds it the
 * browser's events and carries out its effects.
 *
 * - A new service worker that installed while another controls the page **waits**
 *   (`waiting`): `updateWaiting` is true and "New version · Reload" shows.
 * - Reload sends `skip-waiting` to it (`activating`), then reloads on `controllerchange`, or after
 *   a timeout if that never comes.
 * - A controller that changes without this page asking (another tab activated the new worker)
 *   leaves this page on the old build: `stale`, and Reload reloads plainly. So does a worker that
 *   says it is of another build (`foreign`: also a first visit claimed by a worker a deploy brought
 *   between the page's load and its registration). The first worker claiming a page that had none
 *   is not an update by itself.
 * - With nothing waiting, Reload is the plain reload of ADR-0012 (`fallback`): when the version
 *   check said a newer build is deployed, the service worker is unregistered first, so the reload
 *   reaches the network instead of the cached shell (pwa-register.ts).
 *
 * Whether Reload asks first is reload-question.ts.
 */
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
	/** The worker serving this page said it is of another build. */
	| { readonly type: 'foreign' }
	/** Asked once more right before the reload, the user kept the page (the new worker is in). */
	| { readonly type: 'declined' }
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
		case 'foreign':
			return phase === 'activating' ? stay(phase) : stay('stale');
		case 'declined':
			return phase === 'activating' ? stay('stale') : stay(phase);
	}
}

/** Whether "New version · Reload" shows for this phase (`PwaState.updateWaiting`). */
export function updatePending(phase: UpdatePhase): boolean {
	return phase !== 'current';
}
