// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Looking, saving and waiting for a plan in OneDrive or Dropbox (ADR-0028; phase-5.md "How the sync
 * works"; traits.ts). Part of the controller (core.ts); the merge is merge-flow.ts's.
 *
 * - **Look** (`sync`, `check`): one `head`; only when it moved is the plan read, and taken in or
 *   merged. A look that finds nothing changes nothing on screen. `sync` then sends what is left, if
 *   the plan saves itself; `check`, the timer's, sends what a save has left waiting.
 * - **Save** (`save`, `saveItself`): the text is kept in the browser first and checked by the engine;
 *   what goes out is stored as such (sending.ts); then one conditional write on the base's revision.
 *   `moved` reads, merges and goes on, `ROUNDS` times. A write that stopped half-way is finished by the
 *   next one: what arrived is known again.
 * - **Held back** (hold.ts): new errors are `blocked`; `save()` asks, and `anyway` sends that version. A
 *   merge that is not at the service yet is never sent unless it schedules. Files that had invalid bytes
 *   ask too, and wait for the answer. What only a failure of the engine held goes after its next result.
 * - **What went wrong is one record** (`Trouble`), and what is shown follows from it (`#show`): offline,
 *   busy or signed out, the changes are `queued`, in files; anything else is a failure. It ends as soon
 *   as its cause is gone: a look's with the next look that works, a write's with a write or when nothing
 *   is left to send, the files' when they are others or can be taken in. With nothing to send, waiting is
 *   quiet.
 * - **The timer's look is the retry**, with `sync` on return and when online again: an upload that fails
 *   is tried again at each look that works, for as long as it fails, and not while the page is hidden.
 *   This is meant: the looks are few, and one that works says that the service can be reached. Only a
 *   wait that the service asked for has a time of its own, and until then nothing calls the service.
 * - **The plan's main file is gone, or empty**: looked for once more after `MAIN_AGAIN_MS`, because some
 *   editors delete, rename or empty it when they save. Nothing is taken in or sent meanwhile. Then it is a
 *   failure, and `save()` puts the plan's files back, once nothing holds that save back. The base keeps
 *   its text of them and its revision until they are written: whatever happens before that, the loss
 *   stays known, only the person's Save writes, and a plan that comes back is merged as any other.
 *
 * Over 400 lines: looking, saving and waiting share one state (the trouble, the wait the service asked
 * for, a missing answer, what the person agreed to), and each changes it for the others.
 */
import { encodePlanFile } from '../storage/codec';
import { isStorageFailure, StorageFailure, storageError } from '../storage/types';
import type { StorageError, WorkspacePath, WriteResult } from '../storage/types';
import { othersChanged } from '../workspace/history-remote';
import type { RunRecord, ScheduleCheck } from '../workspace/run-types';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { applyTexts, type ApplyResult } from './apply';
import type { SyncCore } from './core';
import { ErrorHold } from './hold';
import type { Taken, Theirs } from './merge-flow';
import { baseAfter, bytesOf, CANCELLED, changedPaths, textsOf, waitOf, type Texts } from './queue';
import { isProjectFile } from '../workspace/paths';
import { perhapsLate, recognise, remember, unsent, without } from './sending';
import { savesItself } from './traits';
import type { SaveOptions, SyncOutcome } from './types';

/** How often a file may move under one save before it waits. */
export const ROUNDS = 4;
/** When a missing main file is looked for again. */
export const MAIN_AGAIN_MS = 10_000;
/** An upload that was given up does not arrive any more after this. */
export const LATE_MS = 5 * 60_000;
/** The shortest wait a service can ask for; 0 or less is no answer. */
export const MIN_WAIT_MS = 5_000;

/** What went wrong (module comment). */
interface Trouble {
	readonly error: StorageError;
	/** `files`: the files at `head` cannot be taken in: the main file is gone, or a name clashes. */
	readonly from: 'look' | 'write' | 'files';
	readonly head?: string;
	/** The workspace a name clashed with; null for the main file. */
	readonly version?: number | null;
	/** Since when. */
	readonly at: number;
	/** Not yet: the main file is looked for once more. */
	readonly secret?: boolean;
}

/** What a `confirm` named, and whether the person then agreed to send it. */
interface Asked {
	readonly version: number;
	readonly errors: number;
	readonly lossy: ReadonlySet<WorkspacePath>;
	readonly agreed: boolean;
}

const stop = (outcome: SyncOutcome): Taken => ({ kind: 'stop', outcome });
const gone = (what: string): StorageError => storageError('not-found', `sync: ${what}`);

export class CloudFlow {
	readonly #c: SyncCore;
	readonly #hold: ErrorHold;
	/** The switch (`Location.autoSave`). */
	#itself: boolean;
	/** The person asked for a save that has to wait: it goes later, also with the switch off. */
	#wanted = false;
	/** A save was tried and has to wait: the next look that works sends it. */
	#due = false;
	#trouble: Trouble | null = null;
	/** The service asked for a wait: nothing calls it before then. */
	#notBefore = 0;
	#asked: Asked | null = null;
	/** The version `blocked` was found at (an older result does not end it), and if the engine failed. */
	#blocked = { at: 0, engine: false };
	/** An answer is missing: the service may hold something else than the base says. */
	#unsure: boolean;
	#sentAt: number;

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

	/** Applies the service's text past the history, whose steps then move to where their text is. */
	apply(from: WorkspaceSnapshot, target: ReadonlyMap<WorkspacePath, string>): ApplyResult {
		const { workspace, history } = this.#c.d;
		const r = applyTexts(workspace, from, target, null);
		if (r.kind === 'applied') othersChanged(history, from, workspace.snapshot());
		return r;
	}

	/** The switch was turned: off, what waited by itself does not go any more. */
	setItself(on: boolean): void {
		this.#itself = on;
		this.#show();
	}

	/** The person signed in, or was given access. */
	reconnected(): void {
		if (this.#trouble && waitOf(this.#trouble.error) === 'needs-access') this.#trouble = null;
	}

	/** What this device sent and arrived is the base from here on (sending.ts), before `theirs` is merged. */
	async recognise(theirs: Theirs): Promise<void> {
		const c = this.#c;
		const { base } = c;
		const next = await recognise(base, theirs.files, {
			held: (p, sent) => this.#held(p, sent),
			merge: async (p, was, ours, their) => {
				const one = (t: string): Texts => new Map([[p, t]]);
				const from = c.d.workspace.snapshot();
				const m = await c.merges.merge(from, one(was), one(ours), one(their), [p]);
				return { text: m.files.get(p) ?? null, conflicts: m.conflicts };
			},
		});
		c.live();
		if (!next) return;
		if (perhapsLate(base, next, theirs.files)) {
			const head = await c.d.provider.head(c.d.location, c.abort.signal);
			c.live();
			// It arrived after the reading: the next look reads it.
			if (head !== theirs.revision)
				throw new StorageFailure(storageError('server', 'sync: the files moved under the look'));
		}
		await c.setBase(next);
	}

	/** Which of `sent` the file has held since the base; undefined when the history cannot say. */
	async #held(p: WorkspacePath, sent: readonly string[]): Promise<number | null | undefined> {
		const { d, base, abort } = this.#c;
		try {
			const texts = sent.map(encodePlanFile);
			return await d.provider.held?.(d.location, p, base.revision, texts, abort.signal);
		} catch (e) {
			// `not-found`: a deleted file whose history went with it.
			if (isStorageFailure(e) && ['unsupported', 'not-found'].includes(e.error.kind))
				return undefined;
			throw e;
		}
	}

	// Looking ------------------------------------------------------------------------------------

	/** Looks, then sends what is left (module comment). */
	sync(): Promise<SyncOutcome> {
		const c = this.#c;
		return c.run(async () => {
			// It cannot go now: still, what holds it back is found, so "waiting" is true.
			if (this.#closed() && this.#goes() && c.changes > 0 && !c.stored) return this.#send({}, true);
			const t = await this.#look();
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
			const no = this.#closed();
			if (no) return no.kind === 'offline' ? this.#failed(no, 'look') : CANCELLED;
			const t = await this.#look();
			if (t.kind !== 'clean') return t.outcome;
			return this.#due && this.#goes() && c.changes > 0
				? this.#send({}, true, t.pulled)
				: this.#synced(t.pulled);
		}, true);
	}

	/** Why no call may go out now. */
	#closed(): StorageError | null {
		const c = this.#c;
		if (!c.online()) return storageError('offline', 'sync: offline');
		const ms = this.#notBefore - c.now();
		return ms > 0 ? storageError('rate-limited', 'sync: the service asked to wait') : null;
	}

	async #look(): Promise<Taken> {
		const c = this.#c;
		const no = this.#closed();
		if (no) return stop(this.#failed(no, 'look'));
		return this.#asking(async () => {
			const head = await c.d.provider.head(c.d.location, c.abort.signal);
			c.live();
			if (head === null) throw new StorageFailure(gone('the folder is gone'));
			if (head === (c.stored?.theirs.revision ?? c.base.revision)) {
				if (!c.stored) await c.merges.unpend();
				if (c.base.sending && c.now() - this.#sentAt > LATE_MS)
					await c.setBase({ ...c.base, sending: null });
				await this.#reached();
				return c.stored ? c.merges.again(null) : { kind: 'clean', pulled: false };
			}
			return this.#still(head) ?? this.#read();
		});
	}

	/** Runs a look; what the service refuses is its outcome. */
	async #asking<T>(f: () => Promise<T>): Promise<T | (Taken & { kind: 'stop' })> {
		try {
			return await f();
		} catch (e) {
			if (!isStorageFailure(e)) throw e;
			return { kind: 'stop', outcome: this.#failed(e.error, 'look') };
		}
	}

	/** The files at `head` could not be taken in, and nothing has changed since: they are not read again. */
	#still(head: string): Taken | null {
		const t = this.#trouble;
		if (t?.from !== 'files' || t.head !== head) return null;
		if (t.version !== null && t.version !== this.#c.d.workspace.snapshot().version) return null;
		return stop(t.version === null ? this.#missing(head) : { kind: 'failed', error: t.error });
	}

	/** Reads the plan and takes it in. */
	async #read(): Promise<Taken> {
		const c = this.#c;
		c.setWorking('pulling');
		const theirs = await c.merges.readFolder();
		c.live();
		if (this.#lost(theirs)) return stop(this.#missing(theirs.revision));
		const { version } = c.d.workspace.snapshot();
		const t = c.stored ? await c.merges.again(theirs) : await c.merges.take(theirs);
		if (t.kind === 'stop' && t.outcome.kind === 'failed') {
			const { error } = t.outcome;
			if (c.clashes.length > 0 && error !== c.storeFailure) {
				this.#trouble = { error, from: 'files', head: theirs.revision, version, at: c.now() };
			}
			this.#show();
		} else await this.#reached();
		return t;
	}

	/** The files at the service are taken in, or in a conflict that is shown: what that ends is over. */
	async #reached(): Promise<void> {
		const c = this.#c;
		this.#unsure = false;
		const idle = c.count() === 0;
		const t = this.#trouble;
		// A refused write is still refused; one that waits goes now, or does not wait any more.
		const refused = t !== null && (waitOf(t.error) === 'failed' || t.error.kind === 'permission');
		const goes = this.#due && this.#goes();
		if (idle || t?.from !== 'write' || !(refused || goes)) this.#trouble = null;
		if (t?.from === 'files') c.clashes = [];
		if (idle) this.#rest();
		// The store works again: this look wrote what it had to.
		if (c.storeFailure && (await c.flushed())) c.emit();
		this.#show();
	}

	/** Nothing waits any more. */
	#rest(): void {
		this.#due = this.#wanted = false;
	}

	/** Whether the main file is gone or empty at the service, and was not in what we know of it. */
	#lost(theirs: Theirs): boolean {
		const { entry } = this.#c.d.workspace.snapshot();
		const { files } = this.#c.base;
		const text = theirs.files.get(entry);
		return text === undefined ? files.has(entry) : text === '' && files.get(entry) !== '';
	}

	#missing(head: string): SyncOutcome {
		const c = this.#c;
		const old = this.#trouble;
		const at = old?.from === 'files' && old.version === null ? old.at : c.now();
		const error = gone('the main file is gone');
		const secret = c.now() - at < MAIN_AGAIN_MS;
		this.#trouble = { error, from: 'files', head, version: null, at, secret };
		if (secret) c.pushes.schedule(at + MAIN_AGAIN_MS - c.now());
		this.#show();
		return { kind: 'failed', error };
	}

	/** The files that are to be put back in `rest`, what is left of a lost plan. */
	#gone(rest: Theirs): WorkspacePath[] {
		const { base, d } = this.#c;
		const { entry } = d.workspace.snapshot();
		return [...base.files.keys()].filter((p) =>
			p === entry ? !rest.files.get(p) : !rest.files.has(p),
		);
	}

	/** Takes in what is left of a lost plan, as if the lost files were there as the base has them. */
	async #takeRest(rest: Theirs): Promise<Taken> {
		const c = this.#c;
		const first = await c.merges.pending(rest);
		if (first) return first;
		await this.recognise(rest);
		const { files, lossy, revision } = c.base;
		const gone = this.#gone(rest);
		const t = await c.merges.take(
			{
				...rest,
				// Not the one that was read: it would say that the plan is whole there. So `held` may find an
				// older upload of these files, should the person type exactly that text again before the plan
				// is back; it is then taken for sent, and a colleague's newer text wins. Accepted.
				revision,
				files: new Map([...rest.files, ...gone.map((p) => [p, files.get(p) ?? ''] as const)]),
				lossy: new Set([...rest.lossy, ...gone.filter((p) => lossy.has(p))]),
			},
			true,
		);
		this.#show();
		return t;
	}

	// Saving -------------------------------------------------------------------------------------

	/** The person's Save. */
	save(o: SaveOptions): Promise<SyncOutcome> {
		const c = this.#c;
		return c.run(async () => {
			this.#wanted = false;
			if (c.stored) return this.#conflict();
			const t = this.#trouble;
			if (t?.from === 'files' && t.version === null && !t.secret && !this.#closed()) {
				const theirs = await this.#asking(() => c.merges.readFolder());
				c.live();
				if ('outcome' in theirs) return theirs.outcome;
				if (this.#lost(theirs)) return this.#send(o, false, false, theirs);
				this.#trouble = null;
			}
			if (c.count() > 0) return this.#send(o, false);
			const look = await this.#look();
			return look.kind === 'clean' ? this.#synced(look.pulled) : look.outcome;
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

	/** `rest`: what is left of a lost plan; the lost files are put back in it. */
	async #send(
		o: SaveOptions,
		itself: boolean,
		pulled = false,
		rest: Theirs | null = null,
	): Promise<SyncOutcome> {
		const c = this.#c;
		const t = this.#trouble;
		if (itself && t?.from === 'files') {
			// The files there cannot be taken in: only the person writes now.
			this.#due = true;
			return { kind: 'failed', error: t.error };
		}
		let taken = false;
		for (let round = 0; round < ROUNDS; round++) {
			if (!rest && c.count() === 0) return this.#synced(pulled);
			const check = await c.checked(c.d.workspace.snapshot().version);
			// The browser's store first, always (8.1 #1): refused, nothing is sent.
			if (!(await c.flushed())) {
				this.#due = true;
				return { kind: 'failed', error: c.storeFailure! };
			}
			const files = textsOf(check.snapshot);
			const gone = rest ? this.#gone(rest) : [];
			const changed = [...new Set([...changedPaths(files, c.base.files), ...gone])];
			if (changed.length === 0) return this.#synced(pulled);
			const held = await this.#gate(check, changed, o, itself);
			if (held) return held;
			if (!itself) this.#wanted = true;
			const no = this.#closed();
			if (no) return this.#failed(no, 'write');
			const access = await c.d.provider.access(c.d.location);
			c.live();
			if (access !== 'granted')
				return this.#failed(
					storageError(access === 'denied' ? 'permission' : 'auth', access),
					'write',
				);
			if (rest && !taken) {
				taken = true;
				const from = rest;
				const took = await this.#asking(() => this.#takeRest(from));
				if (took.kind !== 'clean') return took.outcome;
				pulled ||= took.pulled;
				continue;
			}
			c.setWorking('saving');
			const before = c.base.sending;
			const r = await this.#write(check, files, changed, rest);
			if (r.status === 'written') return this.#synced(pulled, 1);
			if (r.status === 'failed') return this.#failed(r.error, 'write');
			rest = null;
			const took = await this.#asking(() => this.#read());
			if (took.kind === 'clean' || took.outcome.kind === 'conflict') {
				// `moved` is a clear answer: a file that is as it was did not go out this time.
				const open = changed.filter((p) => c.base.sending?.has(p));
				if (open.length > 0)
					await c.setBase({ ...c.base, sending: unsent(c.base.sending, before, open) });
			}
			if (took.kind !== 'clean') return took.outcome;
			pulled = true;
		}
		return this.#failed(storageError('server', 'sync: the files keep moving'), 'write');
	}

	/** One write, with what goes out stored before and what its answer says after. */
	async #write(
		check: ScheduleCheck,
		files: Texts,
		changed: readonly WorkspacePath[],
		rest: Theirs | null,
	): Promise<WriteResult> {
		const c = this.#c;
		const before = c.base.sending;
		const sure = !this.#unsure;
		await c.setBase({ ...c.base, sending: remember(before, files, changed) });
		this.#unsure = true;
		const r = await c.d.provider.write(
			c.d.location,
			{ base: (rest ?? c.base).revision, files: bytesOf(files, changed), message: null },
			c.abort.signal,
		);
		c.live();
		if (r.status === 'written') {
			this.#sentAt = c.now();
			const next = baseAfter(c.base, r.revision, files, changed, null);
			await c.setBase({ ...next, sending: without(c.base.sending, changed) });
			this.#hold.saved(check);
			this.#unsure = false;
			this.#asked = this.#trouble = null;
			this.#rest();
			c.savedAt = c.now();
			this.#show();
		} else if (r.status === 'failed') {
			const kept = changed.filter((p) => !(r.sent ?? changed).includes(p));
			if (kept.length > 0)
				await c.setBase({ ...c.base, sending: unsent(c.base.sending, before, kept) });
			if (kept.length < changed.length) this.#sentAt = c.now();
			else if (sure) this.#unsure = false;
		} else {
			this.#sentAt = c.now();
			// A refusal is a clear answer for the file that goes last: it did not arrive.
			const last = this.#last(changed);
			if (last) await c.setBase({ ...c.base, sending: unsent(c.base.sending, before, [last]) });
		}
		return r;
	}

	/** Which of these files a write sends last (storage/types.ts): the main file. */
	#last(changed: readonly WorkspacePath[]): WorkspacePath | undefined {
		if (changed.length === 1) return changed[0];
		const main = changed.filter(isProjectFile);
		return main.length === 1 ? main[0] : undefined;
	}

	/** What holds this version back; null when it may go (module comment, "Held back"). */
	async #gate(
		check: ScheduleCheck,
		changed: readonly WorkspacePath[],
		o: SaveOptions,
		itself: boolean,
	): Promise<SyncOutcome | null> {
		const c = this.#c;
		const held = await this.#hold.of(check);
		const n = held ? Math.max(held.errors.length, 1) : 0;
		const { base } = c;
		const lossy = changed.filter(
			(p) => base.lossy.has(p) || (!base.files.has(p) && (c.d.lossy?.has(p) ?? false)),
		);
		const merge = held !== null && c.merging();
		c.blocked = null;
		if (n === 0 && lossy.length === 0) return null;
		const a = this.#asked;
		const same =
			a !== null &&
			a.version === check.version &&
			n <= a.errors &&
			lossy.every((p) => a.lossy.has(p));
		if (!merge && same && (a.agreed || o.anyway)) {
			this.#asked = { ...a, agreed: true };
			return null;
		}
		this.#due = false;
		if (held) this.#block(n, check.version, held.engine);
		if (held && (merge || itself)) return { kind: 'blocked', errors: held.errors };
		if (!itself)
			this.#asked = { version: check.version, errors: n, lossy: new Set(lossy), agreed: false };
		return { kind: 'confirm', version: check.version, errors: held?.errors ?? [], lossy };
	}

	#block(errors: number, at: number, engine: boolean): void {
		this.#c.blocked = errors;
		this.#blocked = { at, engine };
		this.#show();
	}

	/** After `resolve` applied a merge as `version`: whether it schedules, so may go. */
	async resolved(version: number): Promise<SyncOutcome> {
		const c = this.#c;
		const check = await c.checked(version);
		const held = c.count() > 0 ? await this.#hold.of(check) : null;
		if (!held) {
			// A lost plan is still lost, whatever was chosen in its other files.
			this.#show();
			return { kind: 'merged', commit: c.changes > 0 };
		}
		this.#block(Math.max(held.errors.length, 1), check.version, held.engine);
		return { kind: 'blocked', errors: held.errors };
	}

	/** A new result, or other text: whether what held it back, or went wrong, is still there. */
	evaluate(r: RunRecord | null): void {
		const c = this.#c;
		const t = this.#trouble;
		if (t?.from === 'write' && c.changes === 0 && !this.#unsure) {
			this.#trouble = null;
			this.#rest();
			this.#show(false);
		}
		if (c.blocked === null) return;
		if (c.changes === 0 || c.stored) c.blocked = null;
		else if (r && r.workspaceVersion >= this.#blocked.at) {
			const errors = this.#hold.peek(r);
			if (this.#blocked.engine) {
				// The engine works again: the next look sends it, or finds what else holds it.
				c.blocked = null;
				this.#due = true;
			} else if (errors !== undefined) c.blocked = errors && Math.max(errors.length, 1);
		}
	}

	// What went wrong ----------------------------------------------------------------------------

	/** A call of a flow that is not this one's (core.ts, merge-flow.ts) failed. */
	failed(e: StorageError): SyncOutcome {
		return this.#failed(e, 'look');
	}

	#failed(error: StorageError, from: 'look' | 'write'): SyncOutcome {
		const c = this.#c;
		const why = waitOf(error);
		const asked = error.retryAfterMs ?? 0;
		if (asked > 0)
			this.#notBefore = Math.max(this.#notBefore, c.now() + Math.max(asked, MIN_WAIT_MS));
		const waits = why === 'offline' || why === 'retrying';
		// Files that cannot be taken in are still so when the network is gone.
		if (!(waits && this.#trouble?.from === 'files')) this.#trouble = { error, from, at: c.now() };
		// Refused: only a new save asks again, also when this one had waited before.
		if (from === 'write' && (why === 'failed' || error.kind === 'permission')) this.#due = false;
		this.#show();
		if (c.stored) return this.#conflict();
		if (c.wait) {
			this.#due = true;
			return { kind: 'queued', writes: this.left(), why: c.wait.why };
		}
		if (why === 'needs-access') return { kind: 'needs-access', access: c.access };
		if (why === 'offline' && this.left() === 0) return this.#synced(false);
		return { kind: 'failed', error };
	}

	/** What is shown of it: a failure, a missing access, or a wait. `emit` only when that changes. */
	#show(emit = true): void {
		const c = this.#c;
		const t = this.#trouble;
		// Files that cannot be taken in are a failure, whatever the error is: waiting does not help.
		const why = !t || t.secret ? null : t.from === 'files' ? 'failed' : waitOf(t.error);
		const access =
			why !== 'needs-access' ? 'granted' : t?.error.kind === 'auth' ? 'signed-out' : 'denied';
		// Asking again does not help who has no permission: that waits for the person.
		const waits =
			why !== null &&
			why !== 'failed' &&
			access !== 'denied' &&
			this.#goes() &&
			c.blocked === null &&
			this.left() > 0;
		const at = why === 'retrying' && this.#notBefore > c.now() ? this.#notBefore : null;
		const was = JSON.stringify([c.failure, c.access, c.wait]);
		c.failure = why === 'failed' && t ? t.error : null;
		c.access = access;
		c.wait = waits ? { why, retryAt: at } : null;
		if (c.wait && at !== null) c.pushes.schedule(at - c.now());
		if (emit && JSON.stringify([c.failure, c.access, c.wait]) !== was) c.emit();
	}
}
