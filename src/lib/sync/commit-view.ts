// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Commit sheet offers and what it does with the answer (phase-4.md 11.1, 18.9, 26; T14 part
 * two): pure, so that it is tested without a page; part of the sheet's lazy chunk
 * (components/sync/CommitSheet.svelte draws it).
 *
 * - `modeOf`: what the primary button is, from the draft and the review the controller holds.
 *   An ordinary commit of a plan with engine errors is "Commit anyway" (the errors are named
 *   above it); a merge that does not schedule cannot be committed (no override); a merge with new
 *   warnings is one tap, "Accept the warnings and commit" (26).
 * - `nextOf`: what a `save()` outcome means for the sheet. A `confirm` that names only what the
 *   button already named (the same version, no more errors, no invalid bytes) is answered at once
 *   with `anyway`: the person pressed "Commit anyway" with the errors on screen. Anything else
 *   asks, naming it (18.9, 18.11).
 */
import type { StorageError } from '../storage/types';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import type { CommitDraft, MergeReview, SyncOutcome } from './types';

export type CommitMode =
	/** The runner has not checked the text yet: Commit waits (11.1: enabled once checked). */
	| { readonly kind: 'checking' }
	/** No file differs from what was sent, and no merge waits. */
	| { readonly kind: 'nothing' }
	| { readonly kind: 'ready'; readonly merge: boolean }
	/**
	 * An ordinary commit with engine errors: "Commit anyway", the errors listed (18.9). `errors` is 0
	 * when the check did not give a result (it crashed or timed out): the sheet says so.
	 */
	| { readonly kind: 'anyway'; readonly errors: number }
	/** A merge that does not schedule: no button (18.9, no override); `errors` as above. */
	| { readonly kind: 'blocked'; readonly errors: number }
	/** A merge with warnings neither side had: one tap accepts them (26). */
	| { readonly kind: 'review'; readonly warnings: number };

export function modeOf(draft: CommitDraft | null, review: MergeReview | null): CommitMode {
	if (draft === null) return { kind: 'checking' };
	if (draft.merge && (!draft.ok || review?.blocks)) {
		return {
			kind: 'blocked',
			errors: draft.errors.length || (review?.blocks ? review.messages.length : 0),
		};
	}
	if (draft.merge && review && draft.ok) {
		return { kind: 'review', warnings: review.messages.length };
	}
	if (draft.files.length === 0 && !draft.merge) return { kind: 'nothing' };
	if (!draft.ok) return { kind: 'anyway', errors: draft.errors.length };
	return { kind: 'ready', merge: draft.merge };
}

/** What the sheet does after a `save()` answered (module comment). */
export type Next =
	/** The commit is done, or kept in the queue: close the sheet and say it. */
	| { readonly kind: 'close'; readonly result: CloseResult }
	/** Send it again with `anyway`: the person already saw what it names. */
	| { readonly kind: 'again' }
	/** Ask first, naming the errors and the files with invalid bytes. */
	| {
			readonly kind: 'ask';
			readonly errors: readonly TjpDiagnostic[];
			readonly lossy: readonly string[];
	  }
	| { readonly kind: 'blocked'; readonly errors: readonly TjpDiagnostic[] }
	/** The text changed since the draft: take a new draft and show it (nothing was committed). */
	| { readonly kind: 'changed' }
	| { readonly kind: 'review'; readonly review: MergeReview }
	/** Conflicts wait: close and hand over to the conflict view (T16). */
	| { readonly kind: 'conflict' }
	| { readonly kind: 'access'; readonly access: 'granted' | 'prompt' | 'signed-out' | 'denied' }
	| { readonly kind: 'failed'; readonly error: StorageError };

export type CloseResult =
	'committed' | 'nothing' | 'merged' | 'queued-offline' | 'queued-needs-access' | 'queued-retrying';

/**
 * `sentAnyway`: this call already carried `anyway`. `shown`: what the button named (the mode and
 * the version of the draft it was made from).
 */
export function nextOf(
	o: SyncOutcome,
	shown: { readonly mode: CommitMode; readonly version: number | null },
	sentAnyway: boolean,
): Next {
	switch (o.kind) {
		case 'synced':
			return { kind: 'close', result: o.pushed > 0 ? 'committed' : 'nothing' };
		case 'queued':
			return { kind: 'close', result: `queued-${o.why}` };
		case 'merged':
			return { kind: 'close', result: 'merged' };
		case 'browser-only':
		case 'exists':
		case 'cancelled':
			return { kind: 'close', result: 'nothing' };
		case 'confirm': {
			const m = shown.mode;
			const named =
				!sentAnyway &&
				m.kind === 'anyway' &&
				o.lossy.length === 0 &&
				o.version === shown.version &&
				o.errors.length <= m.errors;
			if (named) return { kind: 'again' };
			return { kind: 'ask', errors: o.errors, lossy: o.lossy };
		}
		case 'blocked':
			return { kind: 'blocked', errors: o.errors };
		case 'review':
			return { kind: 'review', review: o.review };
		case 'changed':
			return { kind: 'changed' };
		case 'conflict':
			return { kind: 'conflict' };
		case 'needs-access':
			return { kind: 'access', access: o.access };
		case 'failed':
			return { kind: 'failed', error: o.error };
	}
}
