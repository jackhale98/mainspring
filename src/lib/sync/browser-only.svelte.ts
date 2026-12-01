// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The controller of a plan kept only in this browser (sync/types.ts; phase-4.md 6.3, 7.1): T4's
 * keeper autosaves it, so there is nothing to save, sync or resolve, and its status is
 * `browser-only` with the last autosave. A chunk of its own, apart from the provider controller
 * (controller.svelte.ts), so that a browser-only plan never fetches the merge or a provider.
 */
import type { KeepState } from '../state/keeping.svelte';
import type { Location } from '../storage/types';
import type {
	CommitDraft,
	ConflictState,
	MergeReview,
	SyncController,
	SyncOutcome,
	SyncStatus,
} from './types';

const BROWSER: Location = { kind: 'browser' };
const ONLY: SyncOutcome = { kind: 'browser-only' };

export class BrowserOnlyController implements SyncController {
	readonly location = BROWSER;
	readonly queue = [] as const;
	readonly conflict: ConflictState | null = null;
	readonly review: MergeReview | null = null;
	readonly unsent = false;
	readonly #keep: () => KeepState;
	#disposed = false;
	readonly status: SyncStatus = $derived.by(() => {
		const k = this.#keep();
		return { kind: 'browser-only', savedAt: k.kind === 'stored' ? k.at : null };
	});

	/** `keep`: the keeping state (reactive), whose last autosave the status shows. */
	constructor(keep: () => KeepState) {
		this.#keep = keep;
	}

	save(): Promise<SyncOutcome> {
		return Promise.resolve(this.#disposed ? { kind: 'cancelled' } : ONLY);
	}

	sync(): Promise<SyncOutcome> {
		return this.save();
	}

	resolve(): Promise<SyncOutcome> {
		return this.save();
	}

	reconnect(): Promise<SyncOutcome> {
		return this.save();
	}

	discardQueued(): Promise<void> {
		return Promise.resolve();
	}

	draft(): Promise<CommitDraft | null> {
		return Promise.resolve(null);
	}

	dispose(): void {
		this.#disposed = true;
	}
}
