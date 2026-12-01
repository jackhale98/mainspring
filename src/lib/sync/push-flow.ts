// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Sending the queue to GitHub, and waiting when it cannot go (phase-4.md 7.3, 18.10; sync/types.ts
 * "History"; queue.ts "The chain"). Part of the controller (core.ts).
 *
 * - **Push.** The queue in order, each write on the one before it. A write that landed sets the
 *   base and leaves the queue in one transaction (`LocalStore.written`, T7 review H2). When the
 *   remote moved, it is pulled and merged (merge-flow.ts), and the queue then goes out as a chain
 *   under a merge commit with both parents; `sync()` makes that commit itself only from exactly the
 *   text the merge applied (merge-flow.ts `mergeWrite`). Only a branch that moved counts towards the
 *   give-up (four times), and an empty queue is always `synced` (T7 review M1). Never forced.
 * - **Waiting** (7.3): offline, for access, or a retry with backoff (queue.ts); a failure with
 *   nothing queued, or one that a retry cannot help, is `failed` at the provider.
 */
import {
	isStorageFailure,
	storageError,
	type StorageError,
	type WriteRequest,
	type WriteResult,
} from '../storage/types';
import { syncStrings } from '../strings-sync';
import type { SyncCore } from './core';
import { backoff, baseAfter, bytesOf, splitChain, waitOf } from './queue';
import type { SyncOutcome } from './types';

const M = syncStrings.message;
/** How often the branch may move under one push before it gives up for now. */
export const MOVES = 4;

export class PushFlow {
	readonly #c: SyncCore;
	#retry: unknown = null;
	#attempts = 0;

	constructor(core: SyncCore) {
		this.#c = core;
	}

	/** The queue to GitHub (module comment). */
	async push(pulled: boolean): Promise<SyncOutcome> {
		const c = this.#c;
		let pushed = 0;
		let moves = 0;
		for (;;) {
			if (c.queue.length === 0) {
				this.settled();
				return { kind: 'synced', revision: c.base.revision, pulled, pushed };
			}
			if (moves >= MOVES)
				return this.waitFor(storageError('server', 'sync: the branch keeps moving'));
			if (!c.online()) return this.waitFor(storageError('offline', 'sync: offline'));
			const access = await c.d.provider.access(c.d.location);
			c.live();
			c.access = access;
			if (access !== 'granted') return this.waitFor(storageError('auth', `access: ${access}`));
			const { chain, rest } = splitChain(c.base, c.queue);
			if (chain.length > 0 && rest.length === 0) {
				const stopped = await c.merges.mergeWrite();
				if (stopped) return stopped;
				continue;
			}
			c.setWorking('committing');
			let parent: string | null = c.base.merge?.chain ?? null;
			for (const w of chain) {
				const r = await this.#write({
					base: parent ?? c.base.revision,
					files: bytesOf(w.files, w.changed),
					message: w.message ?? M.edit([...w.changed]),
				});
				if (r.status === 'failed') return this.waitFor(r.error);
				// A chain's start GitHub no longer has: the merge commit goes out alone.
				parent = r.status === 'written' ? r.revision : r.commit;
				if (parent === null) break;
			}
			let moved = false;
			for (const [i, w] of rest.entries()) {
				const merge = i === 0 && chain.length > 0 && parent !== null;
				const r = await this.#write({
					base: c.base.revision,
					files: bytesOf(w.files, w.changed),
					message: w.message ?? M.edit([...w.changed]),
					...(merge ? { parents: [parent!, c.base.revision] } : {}),
				});
				if (r.status === 'failed') return this.waitFor(r.error);
				if (r.status === 'moved') {
					moved = true;
					break;
				}
				const sent = i === 0 ? [...chain, w] : [w];
				await c.written(
					baseAfter(c.base, r.revision, w.files, w.changed, w.summary),
					sent.map((x) => x.id),
				);
				pushed++;
			}
			if (!moved) continue;
			// The remote moved (18.10): pull and merge, then the queue goes out under a merge commit.
			moves++;
			c.setWorking('pulling');
			const theirs = await c.merges.readGitHub();
			c.live();
			const taken = await c.merges.take(theirs, 'github');
			if (taken.kind !== 'clean') return taken.outcome;
			pulled = true;
		}
	}

	async #write(req: WriteRequest): Promise<WriteResult> {
		const c = this.#c;
		c.live();
		const r = await c.d.provider.write(c.d.location, req, c.abort.signal);
		c.live();
		return r;
	}

	/** Nothing left to send: the failure and the wait are over. */
	settled(): void {
		const c = this.#c;
		c.failure = null;
		c.wait = null;
		c.access = 'granted';
		this.#attempts = 0;
		c.savedAt = c.now();
		this.clear();
	}

	/** A failure while the queue waits (7.3): offline, access, or a retry with backoff. */
	waitFor(e: StorageError): SyncOutcome {
		const c = this.#c;
		const why = waitOf(e);
		this.#refused(e);
		if (why === 'failed') return this.failedProvider(e);
		if (c.queue.length === 0) {
			if (why === 'needs-access') return { kind: 'needs-access', access: c.access };
			if (why === 'offline') {
				return { kind: 'synced', revision: c.base.revision, pulled: false, pushed: 0 };
			}
			return this.failedProvider(e);
		}
		const delay = backoff(this.#attempts++, e);
		const retryAt = why === 'needs-access' ? null : c.now() + delay;
		c.wait = { why, retryAt };
		if (retryAt !== null) this.#schedule(delay);
		return { kind: 'queued', writes: c.queue.length, why };
	}

	/** A read or write failed for good (or with nothing queued): `failed` at the provider. */
	failedProvider(e: StorageError): SyncOutcome {
		const c = this.#c;
		const why = waitOf(e);
		if (why === 'offline' && c.queue.length === 0) {
			return { kind: 'synced', revision: c.base.revision, pulled: false, pushed: 0 };
		}
		if (why !== 'failed' && c.queue.length > 0) return this.waitFor(e);
		if (why === 'needs-access') {
			this.#refused(e);
			return { kind: 'needs-access', access: c.access };
		}
		c.failure = e;
		return { kind: 'failed', error: e };
	}

	/** An `auth` or `permission` refusal: the access it means (types.ts `StorageErrorKind`). */
	#refused(e: StorageError): void {
		const c = this.#c;
		if (e.kind === 'auth') c.access = 'signed-out';
		else if (e.kind === 'permission') c.access = c.github ? 'denied' : 'prompt';
	}

	failedRead(e: unknown): SyncOutcome {
		if (isStorageFailure(e)) return this.failedProvider(e.error);
		throw e;
	}

	#schedule(ms: number): void {
		const c = this.#c;
		this.clear();
		const set = c.d.setTimeout ?? ((f, t) => globalThis.setTimeout(f, t));
		this.#retry = set(() => {
			this.#retry = null;
			void c.sync();
		}, ms);
	}

	clear(): void {
		if (this.#retry === null) return;
		const c = this.#c;
		(c.d.clearTimeout ?? ((h) => globalThis.clearTimeout(h as number)))(this.#retry);
		this.#retry = null;
	}
}
