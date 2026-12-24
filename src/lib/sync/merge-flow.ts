// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Taking the provider's text in (sync/types.ts "Applying remote text", "A waiting conflict",
 * "Needs review"; phase-4.md 8.2, 8.3, 26): the pull, the three-way merge, a waiting conflict and
 * its resolution, and the review of a merged schedule. Part of the controller (core.ts).
 *
 * - **No local text** beyond the base (no changed file, nothing queued): the remote text is applied
 *   as one undo step ("Took changes from GitHub", "Reloaded from disk") and becomes the base.
 *   In OneDrive and Dropbox nothing taken in or merged is an undo step (`CloudFlow.apply`).
 * - **Local text**: `mergeWorkspace(base, workspace, remote)` (merge.ts), one step per task slice.
 *   Clean: applied as one undo step ("Merged changes from …"), stored, then the base moves to the
 *   remote head and records the merge (`SyncBase.merge`: the chain of a queue, what is new in the
 *   merged schedule). Conflicts: stored (`StoredConflict`) and shown; nothing applied.
 * - **Files deleted on the provider** are kept with their base text and listed in `kept`. An added
 *   file that is empty on the provider while ours has text is a folder's failed write (types.ts T5
 *   notes): ours is taken.
 * - **Case**: a remote path that differs from a workspace file only by case cannot be added
 *   (`Workspace.addFile` answers `exists` or `clash`): nothing is applied, the base stays, and the
 *   paths are surfaced (`SyncCore.clashes`, a provider failure), never dropped.
 * - The text is applied only to the snapshot the merge saw (`stale` merges again), and only while
 *   the plan is open (`SyncCore.live`, T7 review C1); a merge with local text is marked pending in
 *   the base first (merge-review.ts). What the merge records is merge-review.ts.
 *
 * About 560 lines: the pull, a waiting conflict, its resolution and a landed write share the merge in
 * steps and the new base, which must stay one rule for all three.
 */
import { decodeSnapshot } from '../storage/codec';
import { folderChange } from '../storage/folder-changes';
import type { DecodedFiles, StoredConflict, StoredMerge, SyncBase } from '../storage/store-types';
import {
	isStorageFailure,
	StorageFailure,
	storageError,
	type FolderLocation,
	type GitHubLocation,
	type WorkspacePath,
} from '../storage/types';
import { syncStrings } from '../strings-sync';
import type { MergeConflict, Resolution, WorkspaceMerge } from '../tjp/merge/types';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import type { SyncCore } from './core';
import { EMPTY, oursCounts, pendingMerge, reviewMerge, summarizeBase } from './merge-review';
import { baseAfter, CANCELLED, changedPaths, splitChain, textsOf, type Texts } from './queue';
import type { ResolveOptions, SyncOutcome } from './types';

/** The provider's side: decoded text with the header data (`StoredConflict.theirs`). */
export type Theirs = StoredConflict['theirs'];

export type Taken =
	| { readonly kind: 'clean'; readonly pulled: boolean }
	| { readonly kind: 'stop'; readonly outcome: SyncOutcome };

const U = syncStrings.undo;
const stop = (outcome: SyncOutcome): Taken => ({ kind: 'stop', outcome });
const SLICE_MS = 8;

type Side = string | null;

/** For one conflict id, the last choice wins; earlier ids keep their order. */
export function withChoices(old: readonly Resolution[], add: readonly Resolution[]): Resolution[] {
	const by = new Map<string, Resolution>();
	for (const r of [...old, ...add]) {
		by.delete(r.conflict);
		by.set(r.conflict, r);
	}
	return [...by.values()];
}

export class MergeFlow {
	readonly #c: SyncCore;
	constructor(core: SyncCore) {
		this.#c = core;
	}

	/** The remote head's text, with its parents (only for `#landed`; never stored). */
	async readGitHub(): Promise<Theirs & { readonly parents?: readonly string[] }> {
		const c = this.#c;
		const s = await c.d.provider.read(c.d.location as GitHubLocation, c.abort.signal);
		const theirs: Theirs = { ...decodeSnapshot(s), author: s.author, at: s.at };
		return s.parents ? { ...theirs, parents: s.parents } : theirs;
	}

	async readFolder(): Promise<Theirs> {
		const c = this.#c;
		const s = await c.d.provider.read(c.d.location as FolderLocation, c.abort.signal);
		return { ...decodeSnapshot(s), author: null, at: s.at };
	}

	/** The pull of `sync()` (module comment). */
	async pull(): Promise<Taken> {
		const c = this.#c;
		try {
			if (c.traits.commits) {
				const head = await c.d.provider.head(c.d.location, c.abort.signal);
				if (head === null) throw gone();
				c.live();
				if (c.stored) {
					const next = head === c.stored.theirs.revision ? null : await this.readGitHub();
					c.live();
					return await this.again(next);
				}
				if (head === c.base.revision) {
					await this.unpend();
					return { kind: 'clean', pulled: false };
				}
				const theirs = await this.readGitHub();
				c.live();
				if (await this.#landed(theirs, theirs.parents)) return { kind: 'clean', pulled: false };
				return await this.take(theirs);
			}
			const fc = await folderChange(
				c.d.provider as Parameters<typeof folderChange>[0],
				c.d.location as FolderLocation,
				c.base,
				c.abort.signal,
			);
			c.live();
			if (fc.kind === 'gone') throw gone();
			if (fc.kind === 'same') {
				await this.unpend();
				return c.stored ? this.again(null) : { kind: 'clean', pulled: false };
			}
			if (fc.kind === 'touched') {
				await c.setBase({ ...c.base, revision: fc.revision });
				return c.stored ? this.again(null) : { kind: 'clean', pulled: false };
			}
			if (c.stored) return this.again(fc.theirs);
			return await this.take(fc.theirs);
		} catch (e) {
			if (isStorageFailure(e)) return stop(c.failed(e.error));
			throw e;
		}
	}

	/**
	 * The remote head is the queue's first writes, landed already (T7 review H2: a tab that died
	 * before it stored that, or an answer that was lost): it differs from the base in exactly those
	 * writes' files, with their text. Then they are written at the head, not merged again.
	 *
	 * With a chain waiting under a merge (queue.ts), what lands first is the merge commit: the
	 * chain and the first write after it. The head is that commit when its second parent is the
	 * base (the remote side it merged) and its text is the base's with that write's files (T7
	 * re-check: the chain's tip is made again on every attempt, so its id cannot be compared).
	 */
	async #landed(theirs: Theirs, parents: readonly string[] | undefined): Promise<boolean> {
		const c = this.#c;
		const base = c.base;
		const { chain, rest } = splitChain(base, c.queue);
		if (chain.length > 0 && (parents?.length !== 2 || parents[1] !== base.revision)) return false;
		const writes = chain.length > 0 ? rest : c.queue;
		const expected = new Map(base.files);
		const changed = new Set<WorkspacePath>();
		let match = -1;
		for (const [k, w] of writes.entries()) {
			for (const p of w.changed) {
				expected.set(p, w.files.get(p) ?? '');
				changed.add(p);
			}
			let same = true;
			for (const p of new Set([...theirs.files.keys(), ...expected.keys()])) {
				const t = theirs.files.get(p);
				if (t === undefined && base.kept.has(p) && !changed.has(p)) continue;
				if (t !== expected.get(p)) {
					same = false;
					break;
				}
			}
			if (same) match = k;
			// Under a merge only the merge commit itself can be the head's second-parent match.
			if (chain.length > 0) break;
		}
		if (match < 0) return false;
		const sent = [...chain, ...writes.slice(0, match + 1)];
		const last = sent.at(-1)!;
		const next = baseAfter(base, theirs.revision, expected, changed, last.summary);
		await c.written(
			next,
			sent.map((w) => w.id),
		);
		return true;
	}

	/**
	 * The head is the base: a pending merge of another revision is one the branch no longer reaches
	 * (it was forced back), so there is nothing to take in again; it goes (T7 re-check P1), and with
	 * it a merge record that held nothing else.
	 */
	async unpend(): Promise<void> {
		const c = this.#c;
		const m = c.base.merge;
		if (!m?.pending) return;
		const { pending: _pending, ...rest } = m;
		const empty = rest.chain === null && rest.over.size === 0 && rest.edits.length === 0;
		await c.setBase({ ...c.base, merge: empty ? null : rest });
	}

	/** A conflict waits: a newer remote side replaces theirs (choices kept by id), else nothing. */
	async again(theirs: Theirs | null): Promise<Taken> {
		const c = this.#c;
		const s = c.stored;
		if (!s) return { kind: 'clean', pulled: false };
		if (theirs) {
			await c.cloud?.recognise(theirs);
			const next: StoredConflict = { ...s, theirs };
			await c.setStored(next);
			const m = await this.#merge(c.d.workspace.snapshot(), next.theirs.files);
			c.live();
			if (m.conflicts.length === 0) {
				// Theirs moved and the merge is clean now: take it as an ordinary pull.
				await c.setStored(null);
				c.conflict = null;
				return this.take(theirs);
			}
			this.#show(next, m);
		}
		const n = c.conflict?.merge.conflicts.length ?? 0;
		return stop({ kind: 'conflict', conflicts: n });
	}

	/** Shows a waiting conflict (`ConflictState`), keeping the choices whose conflict still exists. */
	#show(s: StoredConflict, m: WorkspaceMerge): void {
		const ids = new Set(m.conflicts.map((x) => x.id));
		this.#c.conflict = {
			theirs: s.theirs,
			merge: m,
			choices: s.choices.filter((r) => ids.has(r.conflict)),
		};
		this.#c.emit();
	}

	/** On start: a stored conflict is computed again from the text now. */
	async restore(): Promise<void> {
		const c = this.#c;
		if (!c.stored) return;
		const m = await this.#merge(c.d.workspace.snapshot(), c.stored.theirs.files);
		c.live();
		if (m.conflicts.length === 0) {
			// The text changed so that nothing is in conflict any more: the next sync takes theirs.
			await c.setStored(null);
			c.conflict = null;
			c.emit();
			return;
		}
		this.#show(c.stored, m);
	}

	#merge(from: WorkspaceSnapshot, theirs: Texts): Promise<WorkspaceMerge> {
		return this.merge(from, this.#c.base.files, textsOf(from), theirs);
	}

	/**
	 * The workspace merge in steps, a slice of steps per task (tjp/merge/types.ts rule 5); `paths`: of
	 * these files alone.
	 */
	async merge(
		from: WorkspaceSnapshot,
		base: Texts,
		ours: Texts,
		theirs: Texts,
		paths: Iterable<WorkspacePath> = new Set([...ours.keys(), ...theirs.keys(), ...base.keys()]),
	): Promise<WorkspaceMerge> {
		const m = await import('./merge');
		const c = this.#c;
		const ctx = {
			includes: from.includes,
			files: from.files,
			others: { base, ours, theirs },
		};
		const pause = c.d.pause ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
		c.live();
		const now = () => globalThis.performance?.now() ?? Date.now();
		const files = new Map<WorkspacePath, string>();
		const conflicts: MergeConflict[] = [];
		let since = now();
		const run = async <T>(steps: Generator<void, T, void>): Promise<T> => {
			let r = steps.next();
			while (!r.done) {
				if (now() - since >= SLICE_MS) {
					await pause();
					c.live();
					since = now();
				}
				r = steps.next();
			}
			return r.value;
		};
		for (const p of paths) {
			const [b, o, t] = [base, ours, theirs].map((x) => x.get(p) ?? null) as [Side, Side, Side];
			const done = await run(m.mergeFileSteps(p, b, o, t, ctx));
			if (done.text !== null) files.set(p, done.text);
			conflicts.push(...done.conflicts);
		}
		conflicts.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.at.from - y.at.from));
		return run(m.costSteps({ files, conflicts }, [base, ours, theirs], ctx));
	}

	/**
	 * Remote text that was being applied when the tab died or the store refused: taken in again before
	 * `theirs` (merge-review.ts `pendingMerge`), so the workspace's copy of it is not ours. What this
	 * device sent was found in it before it was stored. Null when nothing stops.
	 */
	async pending(theirs: Theirs): Promise<Taken | null> {
		const pending = this.#c.base.merge?.pending;
		if (!pending || pending.revision === theirs.revision) return null;
		const done = await this.take(pending.theirs, true);
		return done.kind === 'clean' ? null : done;
	}

	/** Takes the provider's text in (module comment). `known`: what this device sent is found in it. */
	async take(theirs: Theirs, known = false): Promise<Taken> {
		const c = this.#c;
		const { commits } = c.traits;
		const first = await this.pending(theirs);
		if (first) return first;
		// What this device sent itself is not theirs (sending.ts).
		if (!known) await c.cloud?.recognise(theirs);
		for (let attempt = 0; attempt < 3; attempt++) {
			// Each try stores the text it merges first (8.1 #1), also after a `stale`.
			if (!(await c.flushed())) return stop({ kind: 'failed', error: c.storeFailure! });
			const from = c.d.workspace.snapshot();
			const ours = textsOf(from);
			const remote = residual(c.base, ours, theirs.files);
			if (c.cloud && !brings(c.base, remote)) {
				// Only what this device sent: nothing to apply, and no merge (hold.ts asks which it is).
				const { pending: _pending, ...merge } = c.base.merge ?? EMPTY;
				const next = this.#newBase(theirs, remote, ours, null);
				await c.setBase({ ...next, merge: c.base.merge && next.merge ? merge : null });
				this.#done();
				return { kind: 'clean', pulled: false };
			}
			const local = changedPaths(ours, c.base.files).length > 0 || c.queue.length > 0;
			const plain = c.queue.length > 0 && sameTexts(ours, c.queue.at(-1)?.files);
			if (!local) {
				const target = new Map(remote);
				for (const p of keptOf(c.base, remote)) target.set(p, c.base.files.get(p) ?? '');
				const label = commits ? U.pulledGitHub : U.reloaded;
				await pendingMerge(c, theirs, new Map());
				if (c.d.workspace.snapshot().version !== from.version) continue;
				const r = c.apply(from, target, label);
				if (r.kind === 'stale') continue;
				if (r.kind === 'clash') return stop(this.#clash(r.paths));
				if (!(await c.flushed())) return stop({ kind: 'failed', error: c.storeFailure! });
				await c.setBase(this.#newBase(theirs, remote, target, null));
				this.#done();
				return { kind: 'clean', pulled: r.kind === 'applied' };
			}
			const before = commits ? await c.checked(from.version) : null;
			if (before && before.version !== from.version) continue;
			const m = await this.#merge(from, remote);
			if (c.d.workspace.snapshot().version !== from.version) continue;
			if (m.conflicts.length > 0) {
				const s: StoredConflict = {
					theirs: { ...theirs, files: remote },
					foundAt: c.now(),
					choices: [],
				};
				await c.setStored(s);
				this.#show(s, m);
				return stop({ kind: 'conflict', conflicts: m.conflicts.length });
			}
			const mine = commits ? oursCounts(c.base, theirs.revision, before) : null;
			await pendingMerge(c, theirs, mine ?? new Map());
			if (c.d.workspace.snapshot().version !== from.version) continue;
			const label = commits ? U.mergedGitHub : U.mergedDisk;
			const r = c.apply(from, m.files, label);
			if (r.kind === 'stale') continue;
			if (r.kind === 'clash') return stop(this.#clash(r.paths));
			if (!(await c.flushed())) return stop({ kind: 'failed', error: c.storeFailure! });
			const version = r.kind === 'applied' ? r.version : from.version;
			const merge = mine ? await reviewMerge(c, version, mine, from, ours, remote) : null;
			await c.setBase(this.#newBase(theirs, remote, m.files, merge));
			// sync() may commit the merge itself only from exactly this text (T7 review H1).
			c.auto = plain && c.d.workspace.snapshot().version === version ? version : null;
			this.#done();
			return { kind: 'clean', pulled: true };
		}
		return stop({ kind: 'failed', error: storageError('server', 'sync: the text kept changing') });
	}

	#done(): void {
		const c = this.#c;
		c.clashes = [];
		c.failure = null;
		c.access = 'granted';
		c.savedAt = c.now();
		c.recount();
	}

	#clash(paths: readonly WorkspacePath[]): SyncOutcome {
		const c = this.#c;
		c.clashes = paths;
		const error = storageError('server', `case: ${paths.join(', ')}`);
		c.failure = error;
		c.emit();
		return { kind: 'failed', error };
	}

	/** The base after taking `theirs` in: its text, plus the kept files with their base text. */
	#newBase(theirs: Theirs, remote: Texts, result: Texts, merge: StoredMerge | null): SyncBase {
		const c = this.#c;
		const files = new Map(remote);
		const kept = new Set<WorkspacePath>();
		for (const p of keptOf(c.base, remote)) {
			if (!result.has(p)) continue;
			files.set(p, c.base.files.get(p) ?? '');
			kept.add(p);
		}
		const next = { revision: theirs.revision, files, lossy: theirs.lossy, kept, summary: null };
		if (!c.cloud) return { ...next, merge };
		// A merge that is not at the service yet must schedule before it goes; uploads still open stay known.
		const unsent = changedPaths(result, files).length > 0;
		return { ...next, merge: unsent ? EMPTY : null, sending: c.base.sending ?? null };
	}

	/** Gives the base a summary of its own text when it has none (merge-review.ts, M2). */
	summarizeBase(): Promise<void> {
		return summarizeBase(this.#c);
	}

	/**
	 * After a pull: a merge waiting stops `sync()` before it commits (26: `blocked`, `review`),
	 * judged by a fresh check of the text now. Stopping ends any merge commit `sync()` would have
	 * made: it waits for an explicit Commit (T7 review H1).
	 */
	async waiting(): Promise<SyncOutcome | null> {
		const c = this.#c;
		if (!c.traits.commits || !c.merging()) return null;
		const check = await c.checked(c.d.workspace.snapshot().version);
		if (c.blocked !== null) {
			c.auto = null;
			const errors = check.errors.length > 0 ? check.errors : (c.review?.messages ?? []);
			return { kind: 'blocked', errors };
		}
		if (c.review) {
			c.auto = null;
			return { kind: 'review', review: c.review };
		}
		return null;
	}

	/**
	 * The merge commit of a chain (queue.ts): queued by `sync()` itself only when the merge applied
	 * text that held nothing beyond the queue's last write, and the workspace is still exactly that
	 * text (`SyncCore.auto`, T7 review H1); null once queued, else what stops the push.
	 */
	async mergeWrite(): Promise<SyncOutcome | null> {
		const c = this.#c;
		const stopped = await this.waiting();
		if (stopped) return stopped;
		// "Commit merge" waits for the person; it is not waiting for the network (re-check).
		const waits = (): SyncOutcome => {
			c.wait = null;
			return { kind: 'merged', commit: true };
		};
		const auto = c.auto;
		if (auto === null || c.d.workspace.snapshot().version !== auto) return waits();
		const check = await c.checked(auto);
		if (check.version !== auto || c.auto !== auto) return waits();
		if (!check.ok) {
			c.auto = null;
			c.blocked = Math.max(check.errors.length, 1);
			return { kind: 'blocked', errors: check.errors };
		}
		const p = c.prepare(check);
		c.auto = null;
		await c.enqueue(p, `${p.message.subject}\n\n${p.message.body}`.trimEnd());
		return null;
	}

	/** `resolve` (sync/types.ts; 8.3 "Apply and check"). */
	resolve(r: readonly Resolution[], o?: ResolveOptions): Promise<SyncOutcome> {
		const c = this.#c;
		const { commits } = c.traits;
		const apply = o?.apply !== false;
		return c.run(async () => {
			const s = c.stored;
			if (!s) return CANCELLED;
			const choices = withChoices(s.choices, r);
			for (let attempt = 0; attempt < 3; attempt++) {
				if (!(await c.flushed())) return { kind: 'failed', error: c.storeFailure! };
				const from = c.d.workspace.snapshot();
				const ours = textsOf(from);
				// Holding (`apply: false`) applies nothing, so it needs no check of ours' schedule.
				const before = commits && apply ? await c.checked(from.version) : null;
				if (before && before.version !== from.version) continue;
				const m = await this.#merge(from, s.theirs.files);
				if (c.d.workspace.snapshot().version !== from.version) continue;
				const ids = new Set(m.conflicts.map((x) => x.id));
				const kept = choices.filter((x) => ids.has(x.conflict));
				const next: StoredConflict = { ...s, choices: kept };
				await c.setStored(next);
				this.#show(next, m);
				const { isUnresolved, resolve } = await import('./merge');
				c.live();
				const files = m.conflicts.length === 0 ? m.files : resolve(m, kept);
				if (!apply) {
					return { kind: 'conflict', conflicts: isUnresolved(files) ? files.unresolved.length : 0 };
				}
				if (isUnresolved(files)) return { kind: 'conflict', conflicts: files.unresolved.length };
				const mine = commits ? oursCounts(c.base, s.theirs.revision, before) : null;
				await pendingMerge(c, s.theirs, mine ?? new Map());
				if (c.d.workspace.snapshot().version !== from.version) continue;
				const label = commits ? U.mergedGitHub : U.mergedDisk;
				const a = c.apply(from, files, label);
				if (a.kind === 'stale') continue;
				if (a.kind === 'clash') return this.#clash(a.paths);
				if (!(await c.flushed())) return { kind: 'failed', error: c.storeFailure! };
				const version = a.kind === 'applied' ? a.version : from.version;
				const merge = mine ? await reviewMerge(c, version, mine, from, ours, s.theirs.files) : null;
				await c.setBase(this.#newBase(s.theirs, s.theirs.files, files, merge));
				await c.setStored(null);
				c.conflict = null;
				c.auto = null;
				this.#done();
				if (c.cloud) return c.cloud.resolved(version);
				if (!commits) {
					// A folder's Save is never blocked (18.9), but the person is told whether the merged
					// text schedules: the engine's check of exactly the applied version (T16 review M1).
					const check = await c.checked(version);
					const commit = c.changes > 0;
					return check.ok
						? { kind: 'merged', commit }
						: { kind: 'merged', commit, errors: check.errors };
				}
				const stopped = await this.waiting();
				if (stopped) return stopped;
				return { kind: 'merged', commit: c.changes > 0 || c.queue.length > 0 };
			}
			return { kind: 'failed', error: storageError('server', 'sync: the text kept changing') };
		});
	}
}

const gone = () => new StorageFailure(storageError('not-found', 'sync: the location is gone'));

/** Whether two file sets hold the same texts (false without `b`). */
function sameTexts(a: Texts, b: Texts | undefined): boolean {
	if (!b || a.size !== b.size) return false;
	for (const [p, t] of a) if (b.get(p) !== t) return false;
	return true;
}

/** Whether `remote` has text that the base has not. */
function brings(base: SyncBase, remote: Texts): boolean {
	return [...remote].some(([p, t]) => base.files.get(p) !== t);
}

/** Base files the provider no longer has: kept (sync/types.ts "Files deleted on the provider"). */
function keptOf(base: SyncBase, remote: Texts): WorkspacePath[] {
	return [...base.files.keys()].filter((p) => !remote.has(p));
}

/**
 * The remote side without a folder's failed added write: a file the base lacks, empty on the
 * provider while ours has text (types.ts contract notes T5), is left out, so ours is taken.
 */
function residual(base: SyncBase, ours: Texts, remote: ReadonlyMap<WorkspacePath, string>): Texts {
	let out: Map<WorkspacePath, string> | null = null;
	for (const [p, t] of remote) {
		if (t !== '' || base.files.has(p) || !(ours.get(p) ?? '')) continue;
		out ??= new Map(remote);
		out.delete(p);
	}
	return out ?? remote;
}

export type { DecodedFiles };
