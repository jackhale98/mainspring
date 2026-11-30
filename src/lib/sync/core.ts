// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The sync controller's state and its flows, without Svelte (sync/types.ts is the contract;
 * controller.svelte.ts makes the reactive `SyncController` of it). One per stored plan at a
 * provider (a folder or a GitHub folder); lazy.
 *
 * What it holds: the base (`SyncBase`), the queue, a waiting conflict, and what the status needs
 * (working, a provider failure, why the queue waits, access, the changes, the review). Every
 * change of those emits a new `CoreView` (`onView`), from which the wrapper derives the status.
 *
 * The flows (one at a time, `run`; sync/types.ts "One call at a time"):
 * - **save, folder** (18.6, 18.9): writes the changed files at once, never waiting for a check.
 *   `moved` reads the folder, merges by text (never by revision: a folder's `moved.head` can be
 *   the base's) and writes again. Invalid bytes ask first (`confirm`, 18.11).
 * - **save, GitHub** (6.5, 18.9, 18.10): waits for the runner's check of the version now, then
 *   queues a write of exactly that snapshot (stored first, 8.1 #1) with its summary and generated
 *   message, then pushes the queue. Engine errors on an ordinary commit and invalid bytes ask
 *   (`confirm`); a merge not yet written cannot be committed unless it schedules (`blocked`), and
 *   new warnings wait for one tap (`review`, phase-4.md 26).
 * - **sync** (8.2): pull (the remote head, its text applied or merged, merge.ts), then push.
 * - **push** (7.3, 18.10): the queue in order, each write on the one before it; a remote that moved
 *   is pulled and merged, and the queue then goes out as a chain under a merge commit with both
 *   parents (queue.ts). Never forced.
 * - **resolve** (8.3): the merge computed again from the text now, the choices kept by id; once
 *   every conflict has a choice, the result applied as one undo step and checked.
 * Merging and taking remote text are merge-flow.ts.
 *
 * Over 400 lines: one class holds the state every flow reads and changes (the base, the queue, the
 * conflict, the waits, the review) and the order the flows run in; the pure rules are in queue.ts,
 * check.ts and commit-message.ts, and the merge flow in merge-flow.ts.
 */
import { buildIndex } from '../tjp/index';
import type { SymbolIndex } from '../tjp/index';
import type { ZoneOffsets } from '../tjp/values';
import { report } from '../report';
import type { LocalStore, PendingWrite, StoredConflict, SyncBase } from '../storage/store-types';
import {
	isStorageFailure,
	storageError,
	type Access,
	type ProviderLocation,
	type StorageError,
	type StorageProvider,
	type WorkspacePath,
	type WriteRequest,
} from '../storage/types';
import type { ScheduleCheck, ScheduleRunner } from '../workspace/run-types';
import type { Workspace } from '../workspace/workspace';
import { countsOf, isErrorKey, messagesOf, stillOver } from './check';
import { commitMessage, messageText, summarize } from './commit-message';
import { syncStrings } from '../strings-sync';
import {
	backoff,
	baseAfter,
	bytesOf,
	CANCELLED,
	changedPaths,
	newWriteId,
	splitChain,
	textsOf,
	waitOf,
	type Texts,
} from './queue';
import type {
	CommitDraft,
	ConflictState,
	MergeReview,
	SaveOptions,
	ScheduleSummary,
	SyncOutcome,
} from './types';
import type { RunRecord } from '../workspace/run-types';
import { MergeFlow } from './merge-flow';

/** What the core needs (controller.svelte.ts builds it from the app). */
export interface SyncDeps {
	readonly id: string;
	readonly location: ProviderLocation;
	readonly workspace: Workspace;
	readonly runner: Pick<ScheduleRunner, 'checked' | 'scheduleOther' | 'subscribe'> &
		Partial<Pick<ScheduleRunner, 'ensureIndex'>>;
	readonly store: Pick<LocalStore, 'setBase' | 'enqueue' | 'dequeue' | 'setConflict'>;
	readonly provider: StorageProvider<ProviderLocation>;
	/** Stores what autosave holds; true when the workspace's text is in the store (8.1 #1). */
	flush(): Promise<boolean>;
	readonly base: SyncBase;
	readonly queue: readonly PendingWrite[];
	readonly conflict: StoredConflict | null;
	/** Files of the plan that had bytes that are not UTF-8 when opened (`StoredPlan.from`). */
	readonly lossy?: ReadonlySet<WorkspacePath>;
	readonly zones?: ZoneOffsets;
	/** Default `navigator.onLine` (true where there is none). */
	readonly online?: () => boolean;
	readonly now?: () => number;
	readonly setTimeout?: (fn: () => void, ms: number) => unknown;
	readonly clearTimeout?: (h: unknown) => void;
	/** One merge step per task (tjp/merge/types.ts rule 5); default a zero timeout. */
	readonly pause?: () => Promise<void>;
}

/** What the status is made of (controller.svelte.ts `statusOf`). */
export interface CoreView {
	readonly working: 'saving' | 'committing' | 'pulling' | 'checking' | null;
	readonly conflict: ConflictState | null;
	readonly review: MergeReview | null;
	/** A merge not yet written does not schedule, or has new errors: engine errors to fix. */
	readonly blocked: number | null;
	readonly failure: StorageError | null;
	readonly storeFailure: StorageError | null;
	readonly queue: readonly PendingWrite[];
	readonly wait: {
		readonly why: 'offline' | 'needs-access' | 'retrying';
		readonly retryAt: number | null;
	} | null;
	readonly access: Access;
	readonly changes: number;
	readonly revision: string;
	readonly savedAt: number;
	/** A merge applied and not yet written (`SyncBase.merge`, with something to write). */
	readonly merging: boolean;
	/** Queued commits wait under a merge commit that waits for `save()` (sync/types.ts "History"). */
	readonly mergeWaits: boolean;
	/** Paths the remote has that differ from a workspace file only by case (not applied). */
	readonly clashes: readonly WorkspacePath[];
}

const failed = (error: StorageError): SyncOutcome => ({ kind: 'failed', error });
const M = syncStrings.message;

/** What a write of a checked version would hold, and the message it would carry. */
interface Prepared {
	readonly check: ScheduleCheck;
	readonly files: Texts;
	readonly changed: readonly WorkspacePath[];
	readonly summary: ScheduleSummary | null;
	readonly message: { readonly subject: string; readonly body: string };
	readonly merge: boolean;
	/** The write is the merge commit (a chain waits under it). */
	readonly mergeCommit: boolean;
}

export class SyncCore {
	readonly d: SyncDeps;
	base: SyncBase;
	queue: readonly PendingWrite[];
	stored: StoredConflict | null;
	conflict: ConflictState | null = null;
	review: MergeReview | null = null;
	blocked: number | null = null;
	working: CoreView['working'] = null;
	failure: StorageError | null = null;
	storeFailure: StorageError | null = null;
	wait: CoreView['wait'] = null;
	access: Access = 'granted';
	changes = 0;
	savedAt: number;
	clashes: readonly WorkspacePath[] = [];
	disposed = false;
	readonly abort = new AbortController();
	readonly merges: MergeFlow;
	#onView: (v: CoreView) => void = () => undefined;
	#chain: Promise<unknown> = Promise.resolve();
	#retry: unknown = null;
	#attempts = 0;
	/** What the last `confirm` named: `save({ anyway })` confirms it for that version. */
	#asked: { version: number; errors: number; lossy: ReadonlySet<string>; review: number } | null =
		null;
	#latest: RunRecord | null = null;

	constructor(d: SyncDeps) {
		this.d = d;
		this.base = d.base;
		this.queue = d.queue;
		this.stored = d.conflict;
		this.savedAt = this.now();
		this.merges = new MergeFlow(this);
	}

	get github(): boolean {
		return this.d.location.kind === 'github';
	}

	now(): number {
		return (this.d.now ?? Date.now)();
	}

	online(): boolean {
		if (this.d.online) return this.d.online();
		return typeof navigator === 'undefined' || navigator.onLine !== false;
	}

	onView(f: (v: CoreView) => void): void {
		this.#onView = f;
		this.emit();
	}

	view(): CoreView {
		return {
			working: this.working,
			conflict: this.conflict,
			review: this.review,
			blocked: this.blocked,
			failure: this.failure,
			storeFailure: this.storeFailure,
			queue: this.queue,
			wait: this.wait,
			access: this.access,
			changes: this.changes,
			revision: this.base.revision,
			savedAt: this.savedAt,
			merging: this.merging(),
			mergeWaits: this.#mergeWaits(),
			clashes: this.clashes,
		};
	}

	emit(): void {
		if (!this.disposed) this.#onView(this.view());
	}

	/** One call at a time; a call after `dispose` is `cancelled`; nothing rejects. */
	run(f: () => Promise<SyncOutcome>): Promise<SyncOutcome> {
		const p = this.#chain.then(async (): Promise<SyncOutcome> => {
			if (this.disposed) return CANCELLED;
			try {
				// The changes as they are now (the wrapper counts them a moment after typing).
				this.recount();
				const o = await f();
				return this.disposed ? CANCELLED : o;
			} catch (e) {
				if (this.disposed) return CANCELLED;
				if (isStorageFailure(e)) return this.#failedProvider(e.error);
				report(e);
				return failed(storageError('server', 'sync: unexpected'));
			} finally {
				this.working = null;
				if (!this.disposed) this.recount();
			}
		});
		this.#chain = p;
		return p;
	}

	setWorking(w: CoreView['working']): void {
		this.working = w;
		this.emit();
	}

	/** The workspace's text in the store first (8.1 #1); a refusal is a store failure. */
	async flushed(): Promise<boolean> {
		const ok = await this.d.flush();
		this.storeFailure = ok ? null : storageError('quota', 'sync: not kept');
		return ok;
	}

	async setBase(b: SyncBase): Promise<void> {
		await this.d.store.setBase(this.d.id, b);
		this.base = b;
		this.recount();
	}

	async setStored(c: StoredConflict | null): Promise<void> {
		await this.d.store.setConflict(this.d.id, c);
		this.stored = c;
	}

	#mergeWaits(): boolean {
		const { chain, rest } = splitChain(this.base, this.queue);
		return chain.length > 0 && rest.length === 0;
	}

	/** A merge applied and not written, with something to write (sync/types.ts "History"). */
	merging(): boolean {
		return !!this.base.merge && (this.changes > 0 || this.queue.length > 0);
	}

	/** Files that differ from the text the next write follows (queue.ts). */
	recount(): void {
		const texts = textsOf(this.d.workspace.snapshot());
		this.changes = changedPaths(texts, this.followed()).length;
		this.evaluate();
	}

	/** The text the next write follows: the last write queued after a merge, or the base. */
	followed(): Texts {
		const { chain, rest } = splitChain(this.base, this.queue);
		if (chain.length > 0) return rest.at(-1)?.files ?? this.base.files;
		return this.queue.at(-1)?.files ?? this.base.files;
	}

	/** The runner published a result: a merge waiting is blocked or reviewed by it (26). */
	ran(r: RunRecord | null): void {
		if (r === this.#latest) return;
		this.#latest = r;
		this.evaluate();
	}

	/** `blocked` and `review` from the newest result (module comment of check.ts). */
	evaluate(): void {
		const r = this.#latest;
		const m = this.base.merge;
		if (!this.github || !m || !this.merging()) {
			this.blocked = null;
			this.review = null;
		} else if (r) {
			const v = this.reviewOf(r, m.over, m.edits);
			const errors = r.diagnostics.filter((x) => x.source === 'engine' && x.severity === 'error');
			const ok = r.result.ok && errors.length === 0;
			this.blocked = !ok || v?.blocks ? Math.max(errors.length, 1) : null;
			this.review = v && (v.blocks || !m.accepted) ? v : null;
		}
		this.emit();
	}

	/** The review of `r` against what a merge allows; null when nothing is over. */
	reviewOf(
		r: RunRecord,
		over: ReadonlyMap<string, number>,
		edits: MergeReview['edits'],
	): MergeReview | null {
		const still = stillOver(over, countsOf(r.result));
		if (still.length === 0) return null;
		return {
			version: r.workspaceVersion,
			messages: messagesOf(r.diagnostics, still),
			blocks: !r.result.ok || still.some(isErrorKey),
			edits,
		};
	}

	/** The runner's check of `version`, the status `checking` meanwhile. */
	async checked(version: number): Promise<ScheduleCheck | null> {
		const prev = this.working;
		this.setWorking('checking');
		try {
			return await this.d.runner.checked(version, this.abort.signal);
		} finally {
			this.setWorking(prev);
		}
	}

	/** The index of exactly `check`'s snapshot (ADR-0018): the runner's when it is of that text. */
	indexOf(check: ScheduleCheck): SymbolIndex {
		try {
			const idx = this.d.runner.ensureIndex?.();
			if (idx?.isFor(check.snapshot)) return idx;
		} catch {
			// The runner could not build one: build it here.
		}
		return buildIndex(
			check.snapshot,
			check.record?.hints,
			this.d.zones ? { zones: this.d.zones } : {},
		);
	}

	// Saving ------------------------------------------------------------------------------------

	save(o: SaveOptions = {}): Promise<SyncOutcome> {
		return this.run(() => (this.github ? this.#saveGitHub(o) : this.#saveFolder(o)));
	}

	/** The lossy files among `changed` (18.11). */
	lossyOf(changed: readonly WorkspacePath[]): WorkspacePath[] {
		return changed.filter((p) => this.base.lossy.has(p) || (this.d.lossy?.has(p) ?? false));
	}

	/** Whether `anyway` confirms what the last `confirm` named (sync/types.ts contract notes). */
	#confirmed(
		o: SaveOptions,
		version: number,
		errors: number,
		lossy: readonly string[],
		review: number,
	): boolean {
		const a = this.#asked;
		return (
			o.anyway === true &&
			a !== null &&
			a.version === version &&
			errors <= a.errors &&
			review <= a.review &&
			lossy.every((p) => a.lossy.has(p))
		);
	}

	async #saveFolder(o: SaveOptions): Promise<SyncOutcome> {
		if (this.conflict) return { kind: 'conflict', conflicts: this.conflict.merge.conflicts.length };
		await this.flushed();
		for (let attempt = 0; attempt < 4; attempt++) {
			const snap = this.d.workspace.snapshot();
			const files = textsOf(snap);
			const changed = changedPaths(files, this.base.files);
			if (changed.length === 0) {
				this.savedAt = this.now();
				return { kind: 'synced', revision: this.base.revision, pulled: attempt > 0, pushed: 0 };
			}
			const lossy = this.lossyOf(changed);
			if (lossy.length > 0 && !this.#confirmed(o, snap.version, 0, lossy, 0)) {
				this.#asked = { version: snap.version, errors: 0, lossy: new Set(lossy), review: 0 };
				return { kind: 'confirm', version: snap.version, errors: [], lossy };
			}
			const access = await this.d.provider.access(this.d.location);
			this.access = access;
			if (access !== 'granted') return { kind: 'needs-access', access };
			this.setWorking('saving');
			const r = await this.d.provider.write(
				this.d.location,
				{ base: this.base.revision, files: bytesOf(files, changed), message: null },
				this.abort.signal,
			);
			if (r.status === 'written') {
				await this.setBase(baseAfter(this.base, r.revision, files, changed, null));
				this.failure = null;
				this.savedAt = this.now();
				return { kind: 'synced', revision: r.revision, pulled: attempt > 0, pushed: 1 };
			}
			if (r.status === 'failed') return this.#failedProvider(r.error);
			// Moved: read the folder and merge by text (types.ts contract notes T5), then again.
			this.setWorking('pulling');
			const taken = await this.merges.take(await this.merges.readFolder(), 'folder');
			if (taken.kind !== 'clean') return taken.outcome;
		}
		return failed(storageError('server', 'folder: moved again and again'));
	}

	/** What a write of `check`'s snapshot holds (module comment; sync/types.ts "What a write holds"). */
	prepare(check: ScheduleCheck): Prepared {
		const files = textsOf(check.snapshot);
		const { chain, rest } = splitChain(this.base, this.queue);
		const mergeCommit = chain.length > 0 && rest.length === 0;
		const changed = changedPaths(files, this.followed());
		const summary = check.record ? summarize(check.record.result, this.indexOf(check)) : null;
		const before = mergeCommit
			? (chain.at(-1)?.summary ?? null)
			: (this.queue.at(-1)?.summary ?? this.base.summary);
		const generated = summary
			? commitMessage(before, summary, changed)
			: { subject: M.edit(changed), body: '' };
		const message = mergeCommit ? { subject: M.merge, body: messageText(generated) } : generated;
		return { check, files, changed, summary, message, merge: this.merging(), mergeCommit };
	}

	async #saveGitHub(o: SaveOptions): Promise<SyncOutcome> {
		if (this.conflict) return { kind: 'conflict', conflicts: this.conflict.merge.conflicts.length };
		this.setWorking('committing');
		if (!(await this.flushed())) return failed(this.storeFailure!);
		const check = await this.checked(this.d.workspace.snapshot().version);
		if (!check) return CANCELLED;
		const p = this.prepare(check);
		const m = this.base.merge;
		let reviewed = 0;
		if (p.merge && m) {
			if (!check.ok) {
				this.blocked = Math.max(check.errors.length, 1);
				return { kind: 'blocked', errors: check.errors };
			}
			const v = check.record ? this.reviewOf(check.record, m.over, m.edits) : null;
			if (v?.blocks) {
				this.blocked = Math.max(v.messages.length, 1);
				return { kind: 'blocked', errors: v.messages };
			}
			if (v && !m.accepted) {
				reviewed = v.messages.length;
				// One tap (26): `anyway` accepts the review shown (from `sync()` or a reload) or the
				// one this call answered, for the same version and no more warnings.
				const shown = this.review;
				const seen =
					o.anyway === true &&
					shown !== null &&
					shown.version === check.version &&
					reviewed <= shown.messages.length;
				if (!seen && !this.#confirmed(o, check.version, 0, [], reviewed)) {
					this.#asked = { version: check.version, errors: 0, lossy: new Set(), review: reviewed };
					this.review = v;
					return { kind: 'review', review: v };
				}
				await this.setBase({ ...this.base, merge: { ...m, accepted: true } });
			}
		}
		if (p.changed.length === 0 && !p.mergeCommit) return this.push(false);
		const lossy = this.lossyOf(p.changed);
		const errors = p.merge ? 0 : check.ok ? 0 : Math.max(check.errors.length, 1);
		if (
			(errors > 0 || lossy.length > 0) &&
			!this.#confirmed(o, check.version, errors, lossy, reviewed)
		) {
			this.#asked = { version: check.version, errors, lossy: new Set(lossy), review: reviewed };
			return {
				kind: 'confirm',
				version: check.version,
				errors: p.merge ? [] : check.errors,
				lossy,
			};
		}
		this.#asked = null;
		await this.enqueue(p, o.message ?? messageText(p.message));
		return this.push(false);
	}

	/** Stores a write of `p` in the queue (8.1 #1: before any network write). */
	async enqueue(p: Prepared, message: string): Promise<void> {
		const w: PendingWrite = {
			id: newWriteId(this.now()),
			createdAt: this.now(),
			base: this.base.revision,
			files: p.files,
			changed: new Set(p.changed),
			message,
			summary: p.summary,
			checkedVersion: p.check.version,
		};
		await this.d.store.enqueue(this.d.id, w);
		this.queue = [...this.queue, w];
		this.recount();
	}

	// Pushing -----------------------------------------------------------------------------------

	/** The queue to GitHub (module comment; queue.ts "The chain"). */
	async push(pulled: boolean): Promise<SyncOutcome> {
		let pushed = 0;
		for (let round = 0; round < 4; round++) {
			if (this.queue.length === 0) {
				this.#settled();
				return { kind: 'synced', revision: this.base.revision, pulled, pushed };
			}
			if (!this.online()) return this.#waitFor(storageError('offline', 'sync: offline'));
			const access = await this.d.provider.access(this.d.location);
			this.access = access;
			if (access !== 'granted') return this.#waitFor(storageError('auth', `access: ${access}`));
			const { chain, rest } = splitChain(this.base, this.queue);
			if (chain.length > 0 && rest.length === 0) {
				const auto = await this.merges.mergeWrite();
				if (auto) return auto;
				continue;
			}
			this.setWorking('committing');
			let parent: string | null = this.base.merge?.chain ?? null;
			for (const w of chain) {
				const r = await this.#write({
					base: parent ?? this.base.revision,
					files: bytesOf(w.files, w.changed),
					message: w.message ?? M.edit([...w.changed]),
				});
				if (r.status === 'failed') return this.#waitFor(r.error);
				// A chain's start GitHub no longer has: the merge commit goes out alone.
				parent = r.status === 'written' ? r.revision : r.commit;
				if (parent === null) break;
			}
			let moved = false;
			for (const [i, w] of rest.entries()) {
				const merge = i === 0 && chain.length > 0 && parent !== null;
				const req: WriteRequest = {
					base: this.base.revision,
					files: bytesOf(w.files, w.changed),
					message: w.message ?? M.edit([...w.changed]),
					...(merge ? { parents: [parent!, this.base.revision] } : {}),
				};
				const r = await this.#write(req);
				if (r.status === 'failed') return this.#waitFor(r.error);
				if (r.status === 'moved') {
					moved = true;
					break;
				}
				await this.setBase(baseAfter(this.base, r.revision, w.files, w.changed, w.summary));
				for (const x of i === 0 ? [...chain, w] : [w]) {
					await this.d.store.dequeue(this.d.id, x.id);
					this.queue = this.queue.filter((q) => q.id !== x.id);
				}
				pushed++;
				this.recount();
			}
			if (!moved) continue;
			// The remote moved (18.10): pull and merge, then the queue goes out under a merge commit.
			this.setWorking('pulling');
			const taken = await this.merges.take(await this.merges.readGitHub(), 'github');
			if (taken.kind !== 'clean') return taken.outcome;
			pulled = true;
		}
		return this.#waitFor(storageError('server', 'sync: the branch keeps moving'));
	}

	async #write(req: WriteRequest) {
		return this.d.provider.write(this.d.location, req, this.abort.signal);
	}

	/** Nothing left to send: the failure and the wait are over. */
	#settled(): void {
		this.failure = null;
		this.wait = null;
		this.access = 'granted';
		this.#attempts = 0;
		this.savedAt = this.now();
		this.#clearRetry();
	}

	/** A failure while the queue waits (7.3): offline, access, or a retry with backoff. */
	#waitFor(e: StorageError): SyncOutcome {
		const why = waitOf(e);
		this.#refused(e);
		if (why === 'failed') return this.#failedProvider(e);
		if (this.queue.length === 0) {
			if (why === 'needs-access') return { kind: 'needs-access', access: this.access };
			if (why === 'offline')
				return { kind: 'synced', revision: this.base.revision, pulled: false, pushed: 0 };
			return this.#failedProvider(e);
		}
		const delay = backoff(this.#attempts++, e);
		const retryAt = why === 'needs-access' ? null : this.now() + delay;
		this.wait = { why, retryAt };
		if (retryAt !== null) this.#schedule(delay);
		return { kind: 'queued', writes: this.queue.length, why };
	}

	/** A read or write failed for good (or with nothing queued): `failed` at the provider. */
	#failedProvider(e: StorageError): SyncOutcome {
		const why = waitOf(e);
		if (why === 'offline' && this.queue.length === 0) {
			return { kind: 'synced', revision: this.base.revision, pulled: false, pushed: 0 };
		}
		if (why !== 'failed' && this.queue.length > 0) return this.#waitFor(e);
		if (why === 'needs-access') {
			this.#refused(e);
			return { kind: 'needs-access', access: this.access };
		}
		this.failure = e;
		return failed(e);
	}

	/** An `auth` or `permission` refusal: the access it means (types.ts `StorageErrorKind`). */
	#refused(e: StorageError): void {
		if (e.kind === 'auth') this.access = 'signed-out';
		else if (e.kind === 'permission') this.access = this.github ? 'denied' : 'prompt';
	}

	failedRead(e: unknown): SyncOutcome {
		if (isStorageFailure(e)) return this.#failedProvider(e.error);
		throw e;
	}

	#schedule(ms: number): void {
		this.#clearRetry();
		const set = this.d.setTimeout ?? ((f, t) => globalThis.setTimeout(f, t));
		this.#retry = set(() => {
			this.#retry = null;
			void this.sync();
		}, ms);
	}

	#clearRetry(): void {
		if (this.#retry === null) return;
		(this.d.clearTimeout ?? ((h) => globalThis.clearTimeout(h as number)))(this.#retry);
		this.#retry = null;
	}

	// Sync --------------------------------------------------------------------------------------

	sync(): Promise<SyncOutcome> {
		return this.run(async () => {
			if (this.github && !this.online()) {
				return this.queue.length > 0
					? this.#waitFor(storageError('offline', 'sync: offline'))
					: { kind: 'synced', revision: this.base.revision, pulled: false, pushed: 0 };
			}
			this.setWorking('pulling');
			const pulled = await this.merges.pull();
			if (pulled.kind !== 'clean') return pulled.outcome;
			if (!this.github) {
				this.failure = null;
				return { kind: 'synced', revision: this.base.revision, pulled: pulled.pulled, pushed: 0 };
			}
			const waiting = this.merges.waiting();
			if (waiting) return waiting;
			return this.push(pulled.pulled);
		});
	}

	discardQueued(writeId: string): Promise<void> {
		return this.run(async () => {
			await this.d.store.dequeue(this.d.id, writeId);
			this.queue = this.queue.filter((w) => w.id !== writeId);
			const m = this.base.merge;
			if (this.queue.length === 0 && m?.chain)
				await this.setBase({ ...this.base, merge: { ...m, chain: null } });
			if (this.queue.length === 0) this.wait = null;
			this.recount();
			return CANCELLED;
		}).then(() => undefined);
	}

	async draft(signal?: AbortSignal): Promise<CommitDraft | null> {
		const c = await this.d.runner.checked(this.d.workspace.snapshot().version, signal);
		if (!c || this.disposed) return null;
		const p = this.prepare(c);
		return {
			version: c.version,
			files: p.changed,
			readded: p.changed.filter((f) => this.base.kept.has(f)),
			message: p.message,
			ok: c.ok,
			errors: c.errors,
			merge: p.merge,
		};
	}

	/** Inside a user gesture: asks for access at once, then syncs (sync/types.ts `reconnect`). */
	reconnect(): Promise<SyncOutcome> {
		const asked = this.d.provider.requestAccess(this.d.location);
		return asked.then((a) => {
			this.access = a;
			this.emit();
			if (a !== 'granted') return { kind: 'needs-access', access: a } as const;
			this.wait = null;
			return this.sync();
		});
	}

	dispose(): void {
		this.disposed = true;
		this.abort.abort();
		this.#clearRetry();
	}
}
