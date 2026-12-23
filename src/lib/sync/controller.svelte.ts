// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The sync controller of a plan at a provider (phase-4.md 6.3; sync/types.ts is the contract):
 * the reactive `SyncController` over `SyncCore` (core.ts). Lazy: the app loads it (attach.ts) when
 * a stored plan at a folder or on GitHub opens; a browser-only plan gets browser-only.svelte.ts.
 *
 * - **Status** (`statusOf`): one state at a time, in the order of sync/types.ts (status-order.ts):
 *   a store failure, working, conflict, blocked, review, a provider failure, queued, needs-access,
 *   changes, saved.
 * - **When it syncs** (6.3, 7.2, 7.3): on start; GitHub on `online` and on focus or the page shown
 *   again, at most once a minute, and on a retry's backoff; a folder on focus and the page shown
 *   again (never by polling, folder-changes.ts `onReturn`); OneDrive and Dropbox on a timer as well,
 *   and they save themselves (cloud-timers.ts).
 * - **What it watches**: the workspace (the changes are counted again a moment after typing
 *   stops) and the runner (a merge waiting is blocked or reviewed by each new result).
 * - **A folder saves itself** only with "Save to the folder automatically" on (18.6; the
 *   location's `autoSave`, off by default): `FOLDER_AUTOSAVE_MS` after the last change. Invalid
 *   bytes still ask (the save answers `confirm`, which the setting does not answer).
 */
import { onReturn } from '../storage/folder-changes';
import type { GitHubAsk } from '../state/github-ask';
import type { SyncBase } from '../storage/store-types';
import type { Location } from '../storage/types';
import type { CommitDraft, ConflictState, MergeReview, Resolution, SaveOptions } from './types';
import type { ResolveOptions } from './types';
import type { SyncController, SyncOutcome, SyncStatus } from './types';
import type { CloudTimers } from './cloud';
import { SyncCore, type CoreView, type SyncDeps } from './core';
import { savesItself, traitsOf } from './traits';

/** How long after a change the changes are counted again. */
export const RECOUNT_MS = 150;
/**
 * A folder with "Save to the folder automatically" on (18.6) saves this long after the last change
 * (after autosave has kept it in the browser).
 */
export const FOLDER_AUTOSAVE_MS = 2_000;
/** GitHub is asked on focus at most this often (6.3). */
export const FOCUS_SYNC_MS = 60_000;

/** The status a view holds (module comment). */
export function statusOf(v: CoreView, online: boolean): SyncStatus {
	if (v.storeFailure) return { kind: 'failed', where: 'store', error: v.storeFailure };
	if (v.working) return { kind: 'working', what: v.working };
	if (v.conflict) return { kind: 'conflict', conflicts: v.conflict.merge.conflicts.length };
	if (v.blocked !== null) return { kind: 'blocked', errors: v.blocked };
	if (v.review && !v.review.blocks) return { kind: 'review', warnings: v.review.messages.length };
	if (v.failure) return { kind: 'failed', where: 'provider', error: v.failure };
	// The queue is in a merge whose commit waits for the person (`merged`, "Commit merge").
	if (v.queue.length > 0 && v.mergeWaits && !v.wait) {
		return { kind: 'changes', files: Math.max(v.changes, 1) };
	}
	if (v.queue.length > 0) {
		const why =
			v.wait?.why ?? (v.access !== 'granted' ? 'needs-access' : online ? 'retrying' : 'offline');
		return { kind: 'queued', writes: v.queue.length, why, retryAt: v.wait?.retryAt ?? null };
	}
	// OneDrive and Dropbox: files that wait for the network, the service or a sign-in.
	if (v.waiting && v.wait) return { kind: 'queued', writes: v.waiting, ...v.wait };
	if (v.access !== 'granted') return { kind: 'needs-access', access: v.access };
	if (v.changes > 0 || v.merging) return { kind: 'changes', files: Math.max(v.changes, 1) };
	return { kind: 'saved', at: v.savedAt, revision: v.revision };
}

/** Where `online`, focus and visibility come from; null for none (tests). */
export interface Page {
	readonly win: EventTarget;
	readonly doc: EventTarget & { readonly visibilityState: DocumentVisibilityState };
}

export interface ControllerOptions extends SyncDeps {
	readonly page?: Page | null;
	/** Sync once on start (default true). */
	readonly syncAtStart?: boolean;
	/** Default `FOLDER_AUTOSAVE_MS` (tests). */
	readonly folderAutoSaveMs?: number;
	/**
	 * Shows the GitHub sheet (state/github-ask.ts) when Reconnect finds a GitHub plan's sign-in gone or
	 * its account shut out of the repository: the person signs in again there, and `done(true)` lets the
	 * Reconnect go on (T15). Without it Reconnect only asks the provider.
	 */
	readonly signIn?: (ask: GitHubAsk) => void;
}

export class Controller implements SyncController {
	/** The location; a folder's `autoSave` follows `setAutoSave` (T17). */
	#location = $state.raw<Location>(null as unknown as Location);
	get location(): Location {
		return this.#location;
	}
	readonly core: SyncCore;
	#v = $state.raw<CoreView>(null as unknown as CoreView);
	readonly status = $derived(statusOf(this.#v, this.#online()));
	readonly unsent = $derived(
		this.#v.changes > 0 || this.#v.queue.length > 0 || this.#v.conflict !== null || this.#v.merging,
	);
	readonly #offs: Array<() => void> = [];
	readonly #watchers = new Set<(s: SyncStatus) => void>();
	#recount: ReturnType<typeof setTimeout> | null = null;
	#autoSave: ReturnType<typeof setTimeout> | null = null;
	readonly #autoSaveMs: number;
	/** When a cloud plan looks and saves; null elsewhere. */
	readonly #timers: CloudTimers | null = null;
	readonly #signIn: ((ask: GitHubAsk) => void) | undefined;
	#lastFocus = -Infinity;
	readonly started: Promise<void>;

	constructor(o: ControllerOptions) {
		this.#location = o.location;
		this.#autoSaveMs = o.folderAutoSaveMs ?? FOLDER_AUTOSAVE_MS;
		this.#signIn = o.signIn;
		this.core = new SyncCore(o);
		this.core.onView((v) => {
			this.#v = v;
			if (this.#watchers.size === 0) return;
			const s = statusOf(v, this.#online());
			for (const f of this.#watchers) f(s);
		});
		this.core.recount();
		this.#offs.push(
			o.workspace.subscribe(() => {
				this.core.touched();
				this.#changed();
			}),
			o.runner.subscribe((s) => this.core.ran(s.latest)),
		);
		const page = o.page === undefined ? defaultPage() : o.page;
		const flow = this.core.cloud;
		if (flow)
			this.#timers = o.cloud!.timers({
				flow,
				page,
				traits: this.core.traits,
				savesItself: () => savesItself(this.#location),
				unsent: () => this.core.changes > 0,
			});
		else if (page) this.#listen(page);
		this.started = this.core
			.run(async () => {
				await this.core.merges.restore();
				return { kind: 'cancelled' };
			})
			.then(() => undefined);
		if (o.syncAtStart !== false) void this.sync();
	}

	#online(): boolean {
		return this.core?.online() ?? true;
	}

	get queue() {
		return this.#v.queue;
	}

	get conflict(): ConflictState | null {
		return this.#v.conflict;
	}

	get review(): MergeReview | null {
		return this.#v.review;
	}

	/** Remote paths that differ from a workspace file only by case (merge-flow.ts "Case"). */
	get clashes() {
		return this.#v.clashes;
	}

	/** Calls `f` with the status at every change of the state, unbatched (tests, the e2e hook). */
	onStatus(f: (s: SyncStatus) => void): () => void {
		this.#watchers.add(f);
		f(this.status);
		return () => void this.#watchers.delete(f);
	}

	save(o?: SaveOptions): Promise<SyncOutcome> {
		return this.core.save(o);
	}

	sync(): Promise<SyncOutcome> {
		return this.core.sync();
	}

	async atRest<T>(f: (base: SyncBase) => Promise<T>): Promise<T | null> {
		let out: T | null = null;
		const { core } = this;
		await core.run(async () => {
			// A merge with nothing left to write waits for nothing (`merging`), and stays behind.
			const merge = core.merging() || core.base.merge?.pending;
			const waits = core.queue.length > 0 || core.stored || core.conflict || merge;
			if (!waits && (await core.flushed())) out = await f({ ...core.base, merge: null });
			return { kind: 'cancelled' };
		});
		return out;
	}

	resolve(r: readonly Resolution[], opts?: ResolveOptions): Promise<SyncOutcome> {
		return this.core.merges.resolve(r, opts).then((o) => {
			// Keeping ours may change no text, yet leave changes to save (18.6; re-check).
			if (o.kind === 'merged' && o.commit) this.#autoSaveSoon();
			return o;
		});
	}

	discardQueued(writeId: string): Promise<void> {
		return this.core.discardQueued(writeId);
	}

	draft(signal?: AbortSignal): Promise<CommitDraft | null> {
		return this.core.draft(signal);
	}

	/**
	 * Asks the provider for access again (a folder's permission, a token's refresh). A GitHub plan
	 * whose sign-in is gone, or whose account is shut out of the repository, then opens the sign-in
	 * sheet (`signIn`, T15) and waits for it: once the account has signed in again the access is asked
	 * for once more and the plan syncs; if the person closes the sheet it answers as before, so the
	 * panel says "Still not connected". `signIn` false: the person has just signed in, so it is not asked.
	 */
	async reconnect(signIn = true): Promise<SyncOutcome> {
		const o = await this.core.reconnect();
		const loc = this.location;
		if (o.kind !== 'needs-access' || loc.kind !== 'github' || !signIn || !this.#signIn) return o;
		if (o.access !== 'signed-out' && o.access !== 'denied') return o;
		const why = o.access;
		const ask = this.#signIn;
		const ok = await new Promise<boolean>((done) =>
			ask({ mode: 'reconnect', location: loc, why, done }),
		);
		return ok && !this.core.disposed ? this.core.reconnect() : o;
	}

	dispose(): void {
		this.core.dispose();
		for (const off of this.#offs.splice(0)) off();
		if (this.#recount !== null) clearTimeout(this.#recount);
		if (this.#autoSave !== null) clearTimeout(this.#autoSave);
		this.#timers?.dispose();
	}

	#changed(): void {
		if (this.#recount !== null) clearTimeout(this.#recount);
		this.#recount = setTimeout(() => {
			this.#recount = null;
			if (!this.core.disposed) this.core.recount();
		}, RECOUNT_MS);
		this.#autoSaveSoon();
	}

	/**
	 * Turns saving by itself on or off for this plan now: "Save to the folder automatically" (18.6; the
	 * setting is Settings', T17), and the switch of a plan in OneDrive or Dropbox (ADR-0028 #6). Turned
	 * on with changes waiting, it saves them a moment later.
	 */
	setAutoSave(on: boolean): void {
		const loc = this.#location;
		if (traitsOf(loc.kind).autoSave === 'never' || savesItself(loc) === on) return;
		this.#location = { ...loc, autoSave: on } as Location;
		this.core.cloud?.setItself(on);
		if (!on) this.#timers?.hold();
		if (!on && this.#autoSave !== null) {
			clearTimeout(this.#autoSave);
			this.#autoSave = null;
		}
		if (on && this.#v.changes > 0) this.#autoSaveSoon();
	}

	/** A folder saves itself only when the person turned that on (18.6); the cloud has its own timers. */
	#autoSaveSoon(): void {
		if (this.#timers) return this.#timers.soon();
		if (!savesItself(this.location)) return;
		if (this.#autoSave !== null) clearTimeout(this.#autoSave);
		this.#autoSave = setTimeout(() => {
			this.#autoSave = null;
			if (!this.core.disposed && !this.core.conflict) void this.save();
		}, this.#autoSaveMs);
	}

	#listen(page: Page): void {
		if (this.location.kind === 'folder') {
			this.#offs.push(onReturn(() => this.sync(), page));
			return;
		}
		const online = () => void this.sync();
		const focus = () => {
			const now = Date.now();
			if (now - this.#lastFocus < FOCUS_SYNC_MS) return;
			this.#lastFocus = now;
			void this.sync();
		};
		const shown = () => {
			if (page.doc.visibilityState === 'visible') focus();
		};
		page.win.addEventListener('online', online);
		page.win.addEventListener('focus', focus);
		page.doc.addEventListener('visibilitychange', shown);
		this.#offs.push(() => {
			page.win.removeEventListener('online', online);
			page.win.removeEventListener('focus', focus);
			page.doc.removeEventListener('visibilitychange', shown);
		});
	}
}

function defaultPage(): Page | null {
	return typeof window === 'undefined' || typeof document === 'undefined'
		? null
		: { win: window, doc: document };
}
