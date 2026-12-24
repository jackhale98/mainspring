// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The sync controller's state and its flows, without Svelte (sync/types.ts is the contract;
 * controller.svelte.ts makes the reactive `SyncController` of it). One per stored plan at a
 * provider; lazy. What differs from place to place is asked of the traits (traits.ts).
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
 * - **OneDrive and Dropbox** have flows of their own (`cloud`, cloud-flow.ts, a chunk loaded only for
 *   them); they use the same merge and the same state here.
 * Saving is save-flow.ts, merging and taking remote text merge-flow.ts (what a merge records
 * merge-review.ts), pushing and waiting push-flow.ts.
 *
 * About 550 lines: the state every flow reads and changes (the base, the queue, the conflict, the
 * review, the waits), the guards on it (`live`, `keep`) and the order the flows run in stay one
 * class; the flows themselves are the modules above.
 *
 * **A plan that closed writes nothing more** (T7 review C1). `dispose` aborts what is open, and
 * every flow calls `live()` after each await and right before it applies text or writes a store
 * record: once disposed it throws `Cancelled`, which `run` answers as `cancelled`. So a merge
 * that was running when the plan closed never reaches the detached workspace or the stored base.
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
} from '../storage/types';
import type { ScheduleCheck, ScheduleRunner } from '../workspace/run-types';
import type { Workspace, WorkspaceSnapshot } from '../workspace/workspace';
import { applyTexts, type ApplyResult } from './apply';
import { countsOf, isErrorKey, messagesOf, stillOver } from './check';
import { CANCELLED, changedPaths, splitChain, textsOf, type Texts } from './queue';
import { PushFlow } from './push-flow';
import { SaveFlow, type Prepared } from './save-flow';
import type { CommitDraft, ConflictState, MergeReview, SaveOptions, SyncOutcome } from './types';
import type { WorkspaceHistory } from '../workspace/history';
import type { RunRecord } from '../workspace/run-types';
import { MergeFlow } from './merge-flow';
import type { CloudFlow, CloudParts } from './cloud';
import { traitsOf, type PlaceTraits } from './traits';

/** What the core needs (controller.svelte.ts builds it from the app). */
export interface SyncDeps {
	readonly id: string;
	readonly location: ProviderLocation;
	readonly workspace: Workspace;
	/** The workspace's undo steps: what others change in a plan in OneDrive or Dropbox is none of them. */
	readonly history: WorkspaceHistory;
	readonly runner: Pick<ScheduleRunner, 'checked' | 'scheduleOther' | 'subscribe'> &
		Partial<Pick<ScheduleRunner, 'ensureIndex'>>;
	readonly store: Pick<LocalStore, 'setBase' | 'enqueue' | 'dequeue' | 'setConflict' | 'written'>;
	readonly provider: StorageProvider<ProviderLocation>;
	/**
	 * Stores what autosave holds; true when the workspace's text is in the store (8.1 #1). Bound to
	 * this plan: false once the plan closed (T7 review C1).
	 */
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
	/** The flows of OneDrive and Dropbox (cloud.ts); needed for a plan there, else left out. */
	readonly cloud?: CloudParts;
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
	/** OneDrive and Dropbox: how many files wait while `wait` is set (nothing is in the queue there). */
	readonly waiting?: number;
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

/** Thrown by `live()` once the controller is disposed; `run` answers `cancelled`. */
export class Cancelled extends Error {
	constructor() {
		super('sync: the plan closed');
		this.name = 'Cancelled';
	}
}

/** A write to the local store failed: the text or the base is not kept (a store failure). */
class StoreFailed extends Error {
	readonly error: StorageError;
	constructor(error: StorageError) {
		super(error.detail);
		this.error = error;
	}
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
	readonly pushes: PushFlow;
	readonly saves: SaveFlow;
	readonly traits: PlaceTraits;
	/** The flows of a cloud plan; null for a folder and GitHub. */
	readonly cloud: CloudFlow | null;
	/**
	 * The workspace version a merge applied when the workspace held nothing beyond the queue's last
	 * write: `sync()` may make the merge commit of exactly that text (T7 review H1). Any change
	 * of the text clears it.
	 */
	auto: number | null = null;
	#onView: (v: CoreView) => void = () => undefined;
	#chain: Promise<unknown> = Promise.resolve();
	#latest: RunRecord | null = null;
	#emits = 0;

	constructor(d: SyncDeps) {
		this.d = d;
		this.base = d.base;
		this.queue = d.queue;
		this.stored = d.conflict;
		this.savedAt = this.now();
		this.merges = new MergeFlow(this);
		this.pushes = new PushFlow(this);
		this.saves = new SaveFlow(this);
		this.traits = traitsOf(d.location.kind);
		const files = this.traits.network && !this.traits.commits;
		if (files && !d.cloud) throw new Error(`sync: no flows for ${d.location.kind}`);
		this.cloud = files ? d.cloud!.flow(this) : null;
	}

	/** Throws `Cancelled` once disposed (module comment). */
	live(): void {
		if (this.disposed) throw new Cancelled();
	}

	/** The workspace changed: a merge commit `sync()` would have made waits for Commit now (H1). */
	touched(): void {
		if (this.auto !== null && this.d.workspace.snapshot().version !== this.auto) this.auto = null;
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
			waiting: this.cloud && this.wait ? this.cloud.left() : 0,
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
		this.#emits++;
		if (!this.disposed) this.#onView(this.view());
	}

	/**
	 * One call at a time; a call after `dispose` is `cancelled`; nothing rejects. `quiet`: a call that
	 * comes to nothing emits nothing (a cloud plan's looks, every 30 seconds).
	 */
	run(f: () => Promise<SyncOutcome>, quiet = false): Promise<SyncOutcome> {
		const p = this.#chain.then(async (): Promise<SyncOutcome> => {
			if (this.disposed) return CANCELLED;
			let emits = this.#emits;
			try {
				// The changes as they are now (the wrapper counts them a moment after typing).
				const was = this.changes;
				if (!quiet || this.count() !== was) this.recount();
				emits = this.#emits;
				const o = await f();
				return this.disposed ? CANCELLED : o;
			} catch (e) {
				if (this.disposed || e instanceof Cancelled) return CANCELLED;
				if (e instanceof StoreFailed) {
					this.storeFailure = e.error;
					// Shown also after a quiet call: the text or the base is not kept.
					this.emit();
					return failed(e.error);
				}
				if (isStorageFailure(e)) return this.failed(e.error);
				report(e);
				return failed(storageError('server', 'sync: unexpected'));
			} finally {
				this.working = null;
				if (!this.disposed && !(quiet && emits === this.#emits)) this.recount();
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
		this.live();
		const ok = await this.d.flush();
		this.live();
		this.storeFailure = ok ? null : storageError('quota', 'sync: not kept');
		return ok;
	}

	/** A store write: only while live, and a failure is a store failure (8.1 #8). */
	async keep(f: () => Promise<void>): Promise<void> {
		this.live();
		try {
			await f();
		} catch (e) {
			if (isStorageFailure(e)) throw new StoreFailed(e.error);
			throw e;
		}
		this.live();
	}

	async setBase(b: SyncBase): Promise<void> {
		await this.keep(() => this.d.store.setBase(this.d.id, b));
		this.base = b;
		this.recount();
	}

	/** A write landed: the new base, and the queued writes it sent leave the queue, at once (H2). */
	async written(b: SyncBase, ids: readonly string[]): Promise<void> {
		await this.keep(() => this.d.store.written(this.d.id, b, ids));
		this.base = b;
		const gone = new Set(ids);
		this.queue = this.queue.filter((w) => !gone.has(w.id));
		this.recount();
	}

	async setStored(c: StoredConflict | null): Promise<void> {
		await this.keep(() => this.d.store.setConflict(this.d.id, c));
		this.stored = c;
	}

	/**
	 * Applies text to the workspace (apply.ts), only while live (C1): one undo step called `label`, but
	 * none in OneDrive and Dropbox, where Undo takes back only this person's own edits.
	 */
	apply(
		from: WorkspaceSnapshot,
		target: ReadonlyMap<WorkspacePath, string>,
		label: string,
	): ApplyResult {
		this.live();
		if (this.cloud) return this.cloud.apply(from, target);
		return applyTexts(this.d.workspace, from, target, label);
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
	count(): number {
		const texts = textsOf(this.d.workspace.snapshot());
		return (this.changes = changedPaths(texts, this.followed()).length);
	}

	/** Counts the changes again and shows what follows from them. */
	recount(): void {
		this.count();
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
		if (this.cloud) {
			this.cloud.evaluate(r);
		} else if (!this.traits.checksMerge || !m || !this.merging()) {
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

	/**
	 * The runner's check of `version`, the status `checking` meanwhile. Throws `Cancelled` when the
	 * plan closed or the runner went (it answers null only then).
	 */
	async checked(version: number): Promise<ScheduleCheck> {
		this.live();
		const prev = this.working;
		this.setWorking('checking');
		let c: ScheduleCheck | null;
		try {
			c = await this.d.runner.checked(version, this.abort.signal);
		} finally {
			if (!this.disposed) this.setWorking(prev);
		}
		this.live();
		if (!c) throw new Cancelled();
		this.ran(c.record);
		return c;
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

	// Saving (save-flow.ts) ----------------------------------------------------------------------

	save(o: SaveOptions = {}): Promise<SyncOutcome> {
		if (this.cloud) return this.cloud.save(o);
		return this.run(() => this.saves.save(o));
	}

	/** What a write of `check`'s snapshot holds (save-flow.ts). */
	prepare(check: ScheduleCheck): Prepared {
		return this.saves.prepare(check);
	}

	/** Stores a write of `p` in the queue (8.1 #1: before any network write). */
	enqueue(p: Prepared, message: string): Promise<void> {
		return this.saves.enqueue(p, message);
	}

	// Pushing (push-flow.ts) --------------------------------------------------------------------

	push(pulled: boolean): Promise<SyncOutcome> {
		return this.pushes.push(pulled);
	}

	/** What a provider's failure comes to: waiting, access, or `failed`. */
	failed(e: StorageError): SyncOutcome {
		return this.cloud ? this.cloud.failed(e) : this.pushes.failedProvider(e);
	}

	// Sync --------------------------------------------------------------------------------------

	sync(): Promise<SyncOutcome> {
		if (this.cloud) return this.cloud.sync();
		return this.run(async () => {
			if (this.traits.network && !this.online()) {
				return this.queue.length > 0
					? this.pushes.waitFor(storageError('offline', 'sync: offline'))
					: { kind: 'synced', revision: this.base.revision, pulled: false, pushed: 0 };
			}
			this.setWorking('pulling');
			const pulled = await this.merges.pull();
			if (pulled.kind !== 'clean') return pulled.outcome;
			if (!this.traits.commits) {
				this.failure = null;
				return { kind: 'synced', revision: this.base.revision, pulled: pulled.pulled, pushed: 0 };
			}
			await this.merges.summarizeBase();
			const waiting = await this.merges.waiting();
			if (waiting) return waiting;
			return this.push(pulled.pulled);
		});
	}

	discardQueued(writeId: string): Promise<void> {
		return this.run(async () => {
			await this.keep(() => this.d.store.dequeue(this.d.id, writeId));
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
		const before = this.followed();
		return {
			version: c.version,
			files: p.changed,
			texts: new Map(
				p.changed.map((f) => [f, [before.get(f) ?? null, p.files.get(f) ?? null]] as const),
			),
			readded: p.changed.filter((f) => this.base.kept.has(f)),
			message: p.message,
			ok: c.ok,
			errors: c.errors,
			merge: p.merge,
			closable: p.closable,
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
			this.cloud?.reconnected();
			return this.sync();
		});
	}

	dispose(): void {
		this.disposed = true;
		this.abort.abort();
		this.pushes.clear();
	}
}
