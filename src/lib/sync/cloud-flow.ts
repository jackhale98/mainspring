// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Looking, saving and waiting for a plan in OneDrive or Dropbox (ADR-0028; phase-5.md "How the sync
 * works"; traits.ts). Part of the controller (core.ts); the merge is merge-flow.ts's.
 *
 * - **Look** (`sync`, `check`): one `head`; only when it moved is the plan read, and taken in or
 *   merged. A look that finds nothing changes nothing on screen. `sync` then sends what is left, if
 *   the plan saves itself; `check`, the timer's, sends only what waited for the service.
 * - **Save** (`save`, `saveItself`): the text is kept in the browser first and checked by the engine;
 *   the fingerprints of what goes out are stored (sending.ts); then one conditional write on the base's
 *   revision. `moved` reads, merges and goes on, `ROUNDS` times. A write that stopped half-way is
 *   finished by the next one: what landed is known by its fingerprint.
 * - **Held back**: new errors (hold.ts) are `blocked`; `save()` asks, and `anyway` sends that version.
 *   A merge that is not at the service yet is never sent with them. Files that had invalid bytes ask
 *   too, and wait for the answer.
 * - **Waiting**: offline, busy or signed out, the changes are `queued`, in files, and go by themselves.
 *   While the service asked for a wait, nothing calls it. With nothing to send, all of that is quiet.
 * - **The plan's main file is gone**: looked for once more after `MAIN_AGAIN_MS`, because some editors
 *   delete and rename when they save. Then it is a failure, and `save()` puts the plan's files back.
 *
 * Over 400 lines: looking, saving and waiting share one state (the wait the service asked for, a missing
 * answer, what the person agreed to), and each changes it for the others.
 */
import { isStorageFailure, StorageFailure, storageError } from '../storage/types';
import type { StorageError, WorkspacePath } from '../storage/types';
import { cloudStrings } from '../strings-cloud';
import type { RunRecord, ScheduleCheck } from '../workspace/run-types';
import type { SyncCore } from './core';
import { ErrorHold } from './hold';
import type { Taken, Theirs } from './merge-flow';
import { backoff, baseAfter, bytesOf, CANCELLED, changedPaths, textsOf, waitOf } from './queue';
import { recognise, remember, without } from './sending';
import { savesItself } from './traits';
import type { SaveOptions, SyncOutcome } from './types';

/** How often a file may move under one save before it waits. */
export const ROUNDS = 4;
/** When a missing main file is looked for again. */
export const MAIN_AGAIN_MS = 10_000;
/** An upload that was given up does not arrive any more after this. */
export const LATE_MS = 5 * 60_000;

/** What a `confirm` named, and what the person then agreed to send. */
interface Asked {
	readonly version: number;
	readonly errors: number;
	readonly lossy: ReadonlySet<WorkspacePath>;
}

const stop = (outcome: SyncOutcome): Taken => ({ kind: 'stop', outcome });

export class CloudFlow {
	readonly #c: SyncCore;
	readonly #hold: ErrorHold;
	/** The switch (`Location.autoSave`). */
	#itself: boolean;
	/** The person asked for a save that has to wait: it goes later, also with the switch off. */
	#wanted = false;
	/** The service asked for a wait: nothing calls it before then. */
	#notBefore = 0;
	#attempts = 0;
	#asked: Asked | null = null;
	#agreed: Asked | null = null;
	/** The version `blocked` was found at: an older result does not end it. */
	#blockedAt = 0;
	/** An answer is missing: the service may hold something else than the base says. */
	#unsure: boolean;
	#sentAt: number;
	/** When the main file was first missing. */
	#missedAt: number | null = null;
	/** The failure shown came from a look, so a look that works ends it. */
	#lookFailed = false;
	/** A revision that was read and could not be taken in: the timer does not read it again. */
	#refused: string | null = null;

	constructor(core: SyncCore) {
		this.#c = core;
		this.#hold = new ErrorHold(core);
		this.#itself = savesItself(core.d.location);
		this.#unsure = !!core.d.base.sending?.size;
		this.#sentAt = core.now();
	}

	/** Files that wait, or 1 while it is not known whether the last save arrived. */
	left(): number {
		return this.#c.stored ? 0 : this.#c.changes || (this.#unsure ? 1 : 0);
	}

	/** The undo step of remote text. */
	label(merged: boolean): string {
		const { kind } = this.#c.d.location;
		const { service, undo } = cloudStrings;
		return undo[merged ? 'merged' : 'took'](
			kind === 'dropbox' ? service.dropbox : service.onedrive,
		);
	}

	/** The switch was turned: off, what waited by itself does not go any more. */
	setItself(on: boolean): void {
		const c = this.#c;
		this.#itself = on;
		if (on || this.#wanted || !c.wait) return;
		c.wait = null;
		c.pushes.clear();
		c.emit();
	}

	/** What was read holds what this device sent: that is the base now (sending.ts). */
	async recognise(theirs: Theirs): Promise<void> {
		const next = await recognise(this.#c.base, theirs);
		if (next) await this.#c.setBase(next);
	}

	// Looking ------------------------------------------------------------------------------------

	/** Looks, then sends what is left (module comment). */
	sync(): Promise<SyncOutcome> {
		const c = this.#c;
		return c.run(async () => {
			// It cannot go now: still, what holds it back is found, so "waiting" is true.
			if (this.#closed() && this.#goes() && c.changes > 0 && !c.stored) return this.#send({}, true);
			const t = await this.#look(false);
			if (t.kind !== 'clean') return t.outcome;
			return this.#goes() && c.changes > 0
				? this.#send({}, true, t.pulled)
				: this.#synced(t.pulled);
		}, true);
	}

	/** The timer's look (module comment). */
	check(): Promise<SyncOutcome> {
		const c = this.#c;
		return c.run(async () => {
			if (this.#closed()) return CANCELLED;
			const waited = c.wait !== null || this.#lookFailed || c.access === 'signed-out';
			const t = await this.#look(true);
			if (t.kind !== 'clean') return t.outcome;
			if (!waited || !this.#goes() || c.changes === 0) return this.#synced(t.pulled);
			if (!c.wait || (c.wait.retryAt ?? 0) <= c.now()) return this.#send({}, true, t.pulled);
			return { kind: 'queued', writes: this.left(), why: c.wait.why };
		}, true);
	}

	/** Why no call may go out now. */
	#closed(): StorageError | null {
		const c = this.#c;
		if (!c.online()) return storageError('offline', 'sync: offline');
		const ms = this.#notBefore - c.now();
		return ms > 0 ? storageError('rate-limited', 'sync: the service asked to wait', ms) : null;
	}

	async #look(timer: boolean): Promise<Taken> {
		const c = this.#c;
		const no = this.#closed();
		if (no) return stop(this.failed(no));
		return this.#asking(async () => {
			const head = await c.d.provider.head(c.d.location, c.abort.signal);
			c.live();
			if (head === null) throw new StorageFailure(gone('the folder is gone'));
			if (timer && head === this.#refused)
				return stop({ kind: 'failed', error: c.failure ?? gone('still') });
			if (head !== (c.stored?.theirs.revision ?? c.base.revision)) return this.#read(head);
			if (c.stored) return c.merges.again(null);
			await c.merges.unpend();
			if (c.base.sending && c.now() - this.#sentAt > LATE_MS)
				await c.setBase({ ...c.base, sending: null });
			this.#reached();
			return { kind: 'clean', pulled: false };
		});
	}

	/** Runs a look; what the service refuses is its outcome. */
	async #asking(f: () => Promise<Taken>): Promise<Taken> {
		try {
			return await f();
		} catch (e) {
			if (!isStorageFailure(e)) throw e;
			const o = this.failed(e.error);
			if (this.#c.failure === e.error) this.#lookFailed = true;
			return stop(o);
		}
	}

	/** Reads the plan and takes it in; `head`: the revision a look saw. */
	async #read(head: string | null = null): Promise<Taken> {
		const c = this.#c;
		c.setWorking('pulling');
		const theirs = await c.merges.readFolder();
		c.live();
		this.#unsure = false;
		this.#refused = head;
		const { entry } = c.d.workspace.snapshot();
		if (!theirs.files.has(entry) && c.base.files.has(entry)) return stop(this.#missing());
		const t = c.stored ? await c.merges.again(theirs) : await c.merges.take(theirs);
		// Only a name that clashes stays refused; text that kept changing is read again.
		if (c.clashes.length === 0) this.#refused = null;
		if (t.kind === 'clean') this.#reached();
		return t;
	}

	/** The service answered with a plan that is taken in: what a failed look showed is over. */
	#reached(): void {
		const c = this.#c;
		this.#missedAt = null;
		this.#refused = null;
		this.#unsure = false;
		const idle = c.changes === 0;
		const over =
			(this.#lookFailed && c.failure !== null) ||
			c.access === 'signed-out' ||
			(idle && (c.wait !== null || c.access !== 'granted'));
		if (this.#lookFailed) c.failure = null;
		this.#lookFailed = false;
		if (idle || c.access === 'signed-out') c.access = 'granted';
		if (idle) this.#rest();
		if (over) c.emit();
	}

	/** Nothing waits any more. */
	#rest(): void {
		this.#c.wait = null;
		this.#c.pushes.clear();
		this.#attempts = 0;
		this.#wanted = false;
	}

	#missing(): SyncOutcome {
		const c = this.#c;
		const error = gone('the main file is gone');
		const now = c.now();
		if (this.#missedAt === null) {
			this.#missedAt = now;
			c.pushes.schedule(MAIN_AGAIN_MS);
		} else if (now - this.#missedAt >= MAIN_AGAIN_MS) {
			c.wait = null;
			c.failure = error;
			this.#lookFailed = true;
		}
		return { kind: 'failed', error };
	}

	/** "Save again": every file the service lost is an added file from here on. */
	async #putBack(): Promise<Taken> {
		const c = this.#c;
		const theirs = await c.merges.readFolder();
		c.live();
		if (!theirs.files.has(c.d.workspace.snapshot().entry)) {
			const files = new Map(c.base.files);
			const kept = new Set(c.base.kept);
			for (const p of c.base.files.keys()) {
				if (theirs.files.has(p)) continue;
				files.delete(p);
				kept.delete(p);
			}
			await c.setBase({ ...c.base, files, kept });
		}
		this.#missedAt = null;
		this.#refused = null;
		this.#lookFailed = false;
		c.failure = null;
		return { kind: 'clean', pulled: false };
	}

	// Saving -------------------------------------------------------------------------------------

	/** The person's Save. */
	save(o: SaveOptions): Promise<SyncOutcome> {
		const c = this.#c;
		return c.run(async () => {
			this.#wanted = false;
			if (c.stored) return this.#conflict();
			if (this.#missedAt !== null && c.failure && !this.#closed()) {
				const back = await this.#asking(() => this.#putBack());
				if (back.kind !== 'clean') return back.outcome;
			}
			if (c.count() > 0) return this.#send(o, false);
			const t = await this.#look(false);
			return t.kind === 'clean' ? this.#synced(t.pulled) : t.outcome;
		});
	}

	/** The save a moment after a change, or as the page is hidden. */
	saveItself(): Promise<SyncOutcome> {
		const c = this.#c;
		return c.run(async () => {
			if (c.stored) return this.#conflict();
			return this.#goes() && c.changes > 0 ? this.#send({}, true) : CANCELLED;
		}, true);
	}

	#goes(): boolean {
		return this.#itself || this.#wanted;
	}

	#conflict(): SyncOutcome {
		return { kind: 'conflict', conflicts: this.#c.conflict?.merge.conflicts.length ?? 0 };
	}

	#synced(pulled: boolean, pushed = 0): SyncOutcome {
		return { kind: 'synced', revision: this.#c.base.revision, pulled, pushed };
	}

	async #send(o: SaveOptions, itself: boolean, pulled = false): Promise<SyncOutcome> {
		const c = this.#c;
		// A plan whose main file is gone is put back by the person only.
		if (itself && this.#missedAt !== null)
			return { kind: 'failed', error: gone('the main file is gone') };
		for (let round = 0; round < ROUNDS; round++) {
			if (c.count() === 0) return this.#synced(pulled);
			const check = await c.checked(c.d.workspace.snapshot().version);
			// The browser's store first, always (8.1 #1): refused, nothing is sent.
			if (!(await c.flushed())) return { kind: 'failed', error: c.storeFailure! };
			const files = textsOf(check.snapshot);
			const changed = changedPaths(files, c.base.files);
			if (changed.length === 0) return this.#synced(pulled);
			const held = await this.#gate(check, changed, o, itself);
			if (held) return held;
			if (!itself) this.#wanted = true;
			const no = this.#closed();
			if (no) return this.failed(no);
			const access = await c.d.provider.access(c.d.location);
			c.live();
			if (access !== 'granted')
				return this.failed(storageError(access === 'denied' ? 'permission' : 'auth', access));
			c.setWorking('saving');
			await c.setBase({ ...c.base, sending: await remember(c.base.sending, files, changed) });
			this.#unsure = true;
			const r = await c.d.provider.write(
				c.d.location,
				{ base: c.base.revision, files: bytesOf(files, changed), message: null },
				c.abort.signal,
			);
			this.#sentAt = c.now();
			c.live();
			if (r.status === 'written') {
				const next = baseAfter(c.base, r.revision, files, changed, null);
				await c.setBase({ ...next, sending: without(c.base.sending, changed) });
				this.#hold.saved(check);
				this.#unsure = false;
				this.#asked = this.#agreed = null;
				this.#lookFailed = false;
				c.failure = null;
				c.access = 'granted';
				this.#rest();
				c.savedAt = c.now();
				return this.#synced(pulled, 1);
			}
			if (r.status === 'failed') return this.failed(r.error);
			const t = await this.#asking(() => this.#read());
			if (t.kind !== 'clean') return t.outcome;
			pulled = true;
		}
		return this.failed(storageError('server', 'sync: the files keep moving'));
	}

	/** What holds this version back; null when it may go (module comment, "Held back"). */
	async #gate(
		check: ScheduleCheck,
		changed: readonly WorkspacePath[],
		o: SaveOptions,
		itself: boolean,
	): Promise<SyncOutcome | null> {
		const c = this.#c;
		const errors = await this.#hold.of(check);
		const n = errors ? Math.max(errors.length, 1) : 0;
		const { base } = c;
		const lossy = changed.filter(
			(p) => base.lossy.has(p) || (!base.files.has(p) && (c.d.lossy?.has(p) ?? false)),
		);
		const agreed = (a: Asked | null): boolean =>
			a !== null &&
			a.version === check.version &&
			n <= a.errors &&
			lossy.every((p) => a.lossy.has(p));
		const merge = c.merging();
		c.blocked = null;
		if (n === 0 && lossy.length === 0) return null;
		if (!(errors && merge) && (agreed(this.#agreed) || (o.anyway && agreed(this.#asked)))) {
			this.#agreed = { version: check.version, errors: n, lossy: new Set(lossy) };
			return null;
		}
		c.wait = null;
		if (errors) {
			c.blocked = n;
			this.#blockedAt = check.version;
			if (merge || itself) return { kind: 'blocked', errors };
		}
		if (!itself) this.#asked = { version: check.version, errors: n, lossy: new Set(lossy) };
		return { kind: 'confirm', version: check.version, errors: errors ?? [], lossy };
	}

	/** After `resolve` applied a merge as `version`: whether it schedules, so may go. */
	async resolved(version: number): Promise<SyncOutcome> {
		const c = this.#c;
		const check = await c.checked(version);
		const errors = c.count() > 0 ? await this.#hold.of(check) : null;
		if (!errors) return { kind: 'merged', commit: c.changes > 0 };
		c.blocked = Math.max(errors.length, 1);
		this.#blockedAt = check.version;
		return { kind: 'blocked', errors };
	}

	/** A new result, or other text: whether the errors that hold it back are still there. */
	evaluate(r: RunRecord | null): void {
		const c = this.#c;
		if (c.blocked === null) return;
		if (c.changes === 0 || c.stored) c.blocked = null;
		else if (r && r.workspaceVersion >= this.#blockedAt) {
			const errors = this.#hold.peek(r);
			if (errors !== undefined) c.blocked = errors && Math.max(errors.length, 1);
		}
	}

	// Waiting ------------------------------------------------------------------------------------

	/** A call that failed (module comment, "Waiting"); shown only when it changes what is shown. */
	failed(e: StorageError): SyncOutcome {
		const c = this.#c;
		const shown = () => `${c.access} ${c.failure?.kind} ${c.wait?.why} ${c.wait?.retryAt}`;
		const was = shown();
		const o = this.#failed(e);
		if (shown() !== was) c.emit();
		return o;
	}

	#failed(e: StorageError): SyncOutcome {
		const c = this.#c;
		const why = waitOf(e);
		if (e.retryAfterMs !== null)
			this.#notBefore = Math.max(this.#notBefore, c.now() + e.retryAfterMs);
		if (why === 'needs-access') {
			c.access = e.kind === 'auth' ? 'signed-out' : 'denied';
			// Signing in again helps the first alone: the second waits for the person.
			if (e.kind === 'permission') c.wait = null;
		}
		if (why === 'failed') {
			c.wait = null;
			c.failure = e;
			return { kind: 'failed', error: e };
		}
		const writes = this.left();
		if (writes === 0 || !this.#goes() || c.blocked !== null || e.kind === 'permission') {
			if (why === 'needs-access') return { kind: 'needs-access', access: c.access };
			if (c.stored) return this.#conflict();
			return why === 'offline' && writes === 0 ? this.#synced(false) : { kind: 'failed', error: e };
		}
		const delay = e.retryAfterMs ?? backoff(this.#attempts++);
		const retryAt = why === 'needs-access' ? null : c.now() + delay;
		c.wait = { why, retryAt };
		c.failure = null;
		if (retryAt !== null) c.pushes.schedule(delay);
		return { kind: 'queued', writes, why };
	}
}

const gone = (what: string): StorageError => storageError('not-found', `sync: ${what}`);
