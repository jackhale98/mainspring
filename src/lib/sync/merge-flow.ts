// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Taking the provider's text in (sync/types.ts "Applying remote text", "A waiting conflict",
 * "Needs review"; phase-4.md 8.2, 8.3, 26): the pull, the three-way merge, a waiting conflict and
 * its resolution, and the review of a merged schedule. Part of the controller (core.ts).
 *
 * - **No local text** beyond the base (no changed file, nothing queued): the remote text is applied
 *   as one undo step ("Took changes from GitHub", "Reloaded from disk") and becomes the base.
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
 * - The text is applied only to the snapshot the merge saw (`stale` merges again).
 *
 * A little over 400 lines: the pull, a waiting conflict and its resolution share the merge in
 * steps, the new base and the review, which must stay one rule for all three.
 */
import { decodeSnapshot } from '../storage/codec';
import { folderChange } from '../storage/folder-changes';
import type { DecodedFiles, StoredConflict, SyncBase } from '../storage/store-types';
import {
	StorageFailure,
	storageError,
	type FolderLocation,
	type GitHubLocation,
	type WorkspacePath,
} from '../storage/types';
import { syncStrings } from '../strings-sync';
import type { MergeConflict, Resolution, WorkspaceMerge } from '../tjp/merge/types';
import type { ScheduleCheck } from '../workspace/run-types';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { applyTexts } from './apply';
import { countsOf, overOf } from './check';
import type { SyncCore } from './core';
import { CANCELLED, changedPaths, textsOf, type Texts } from './queue';
import type { ReviewEdit, SyncOutcome } from './types';

/** The provider's side: decoded text with the header data (`StoredConflict.theirs`). */
export type Theirs = StoredConflict['theirs'];

export type Taken =
	| { readonly kind: 'clean'; readonly pulled: boolean }
	| { readonly kind: 'stop'; readonly outcome: SyncOutcome };

const U = syncStrings.undo;
const stop = (outcome: SyncOutcome): Taken => ({ kind: 'stop', outcome });
const SLICE_MS = 8;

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
	/** The workspace held nothing beyond the queue's last write when the last merge was taken. */
	#plain = false;

	constructor(core: SyncCore) {
		this.#c = core;
	}

	async readGitHub(): Promise<Theirs> {
		const c = this.#c;
		const s = await c.d.provider.read(c.d.location as GitHubLocation, c.abort.signal);
		return { ...decodeSnapshot(s), author: s.author, at: s.at };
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
			if (c.github) {
				const head = await c.d.provider.head(c.d.location, c.abort.signal);
				if (head === null) return stop(c.failedRead(gone()));
				if (c.stored)
					return this.#again(head === c.stored.theirs.revision ? null : await this.readGitHub());
				if (head === c.base.revision) return { kind: 'clean', pulled: false };
				return await this.take(await this.readGitHub(), 'github');
			}
			const fc = await folderChange(
				c.d.provider as Parameters<typeof folderChange>[0],
				c.d.location as FolderLocation,
				c.base,
				c.abort.signal,
			);
			if (fc.kind === 'gone') return stop(c.failedRead(gone()));
			if (fc.kind === 'same')
				return c.stored ? this.#again(null) : { kind: 'clean', pulled: false };
			if (fc.kind === 'touched') {
				await c.setBase({ ...c.base, revision: fc.revision });
				return c.stored ? this.#again(null) : { kind: 'clean', pulled: false };
			}
			if (c.stored) return this.#again(fc.theirs);
			return await this.take(fc.theirs, 'folder');
		} catch (e) {
			return stop(c.failedRead(e));
		}
	}

	/** A conflict waits: a newer remote side replaces theirs (choices kept by id), else nothing. */
	async #again(theirs: Theirs | null): Promise<Taken> {
		const c = this.#c;
		const s = c.stored;
		if (!s) return { kind: 'clean', pulled: false };
		if (theirs) {
			const next: StoredConflict = { ...s, theirs };
			await c.setStored(next);
			const m = await this.#merge(c.d.workspace.snapshot(), next.theirs.files);
			if (m.conflicts.length === 0) {
				// Theirs moved and the merge is clean now: take it as an ordinary pull.
				await c.setStored(null);
				c.conflict = null;
				return this.take(theirs, c.github ? 'github' : 'folder');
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
		this.#show(c.stored, await this.#merge(c.d.workspace.snapshot(), c.stored.theirs.files));
	}

	/** The workspace merge in steps, a slice of steps per task (tjp/merge/types.ts rule 5). */
	async #merge(from: WorkspaceSnapshot, theirs: Texts): Promise<WorkspaceMerge> {
		const m = await import('./merge');
		const c = this.#c;
		const base = c.base.files;
		const ours = textsOf(from);
		const ctx = {
			includes: from.includes,
			files: from.files,
			others: { base, ours, theirs },
		};
		const pause = c.d.pause ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
		const now = () => globalThis.performance?.now() ?? Date.now();
		const files = new Map<WorkspacePath, string>();
		const conflicts: MergeConflict[] = [];
		let since = now();
		for (const p of new Set([...ours.keys(), ...theirs.keys(), ...base.keys()])) {
			const steps = m.mergeFileSteps(
				p,
				base.get(p) ?? null,
				ours.get(p) ?? null,
				theirs.get(p) ?? null,
				ctx,
			);
			let r = steps.next();
			while (!r.done) {
				if (now() - since >= SLICE_MS) {
					await pause();
					since = now();
				}
				r = steps.next();
			}
			if (r.value.text !== null) files.set(p, r.value.text);
			conflicts.push(...r.value.conflicts);
		}
		conflicts.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.at.from - y.at.from));
		return { files, conflicts };
	}

	/** Takes the provider's text in (module comment). */
	async take(theirs: Theirs, kind: 'github' | 'folder'): Promise<Taken> {
		const c = this.#c;
		if (!(await c.flushed())) return stop({ kind: 'failed', error: c.storeFailure! });
		for (let attempt = 0; attempt < 3; attempt++) {
			const from = c.d.workspace.snapshot();
			const ours = textsOf(from);
			const remote = residual(c.base, ours, theirs.files);
			const local = changedPaths(ours, c.base.files).length > 0 || c.queue.length > 0;
			const plain = sameTexts(ours, c.queue.at(-1)?.files);
			if (!local) {
				const target = new Map(remote);
				for (const p of keptOf(c.base, remote)) target.set(p, c.base.files.get(p) ?? '');
				const label = kind === 'github' ? U.pulledGitHub : U.reloaded;
				const r = applyTexts(c.d.workspace, from, target, label);
				if (r.kind === 'stale') continue;
				if (r.kind === 'clash') return stop(this.#clash(r.paths));
				if (!(await c.flushed())) return stop({ kind: 'failed', error: c.storeFailure! });
				await c.setBase(this.#newBase(theirs, remote, target, null));
				this.#done();
				return { kind: 'clean', pulled: r.kind === 'applied' };
			}
			const before = kind === 'github' ? await c.checked(from.version) : null;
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
			const label = kind === 'github' ? U.mergedGitHub : U.mergedDisk;
			const r = applyTexts(c.d.workspace, from, m.files, label);
			if (r.kind === 'stale') continue;
			if (r.kind === 'clash') return stop(this.#clash(r.paths));
			if (!(await c.flushed())) return stop({ kind: 'failed', error: c.storeFailure! });
			const version = r.kind === 'applied' ? r.version : from.version;
			const merge =
				kind === 'github' ? await this.#review(version, before, from, ours, remote) : null;
			await c.setBase(this.#newBase(theirs, remote, m.files, merge));
			this.#plain = plain;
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
	#newBase(
		theirs: Theirs,
		remote: Texts,
		result: Texts,
		merge: NonNullable<SyncBase['merge']> | null,
	): SyncBase {
		const c = this.#c;
		const files = new Map(remote);
		const kept = new Set<WorkspacePath>();
		for (const p of keptOf(c.base, remote)) {
			if (!result.has(p)) continue;
			files.set(p, c.base.files.get(p) ?? '');
			kept.add(p);
		}
		return { revision: theirs.revision, files, lossy: theirs.lossy, kept, summary: null, merge };
	}

	/** What a merged schedule brings that the sides did not (26; check.ts), with both sides' edits. */
	async #review(
		version: number,
		before: ScheduleCheck | null,
		from: WorkspaceSnapshot,
		ours: Texts,
		theirs: Texts,
	): Promise<NonNullable<SyncBase['merge']>> {
		const c = this.#c;
		const base = c.base.files;
		const old = c.base.merge;
		const chain = c.queue.length > 0 ? (old?.chain ?? c.base.revision) : null;
		const over = new Map(old?.over ?? []);
		const after = await c.checked(version);
		const counts = after?.record ? countsOf(after.record.result) : new Map<string, number>();
		if (counts.size > 0) {
			const record = (f: Texts) => Object.fromEntries(f);
			const [t, b] = await Promise.all([
				c.d.runner.scheduleOther(record(theirs), from.entry, c.abort.signal),
				c.d.runner.scheduleOther(record(base), from.entry, c.abort.signal),
			]);
			const mine = before?.record ? countsOf(before.record.result) : new Map<string, number>();
			const found = overOf(counts, mine, t && countsOf(t), b && countsOf(b));
			for (const [k, n] of found) over.set(k, Math.min(n, over.get(k) ?? n));
		}
		const edits: ReviewEdit[] = [];
		if (over.size > 0) {
			for (const file of [...new Set([...base.keys(), ...ours.keys(), ...theirs.keys()])].sort()) {
				const [b, o, t] = [
					base.get(file) ?? null,
					ours.get(file) ?? null,
					theirs.get(file) ?? null,
				];
				if (o !== b || t !== b) edits.push({ file, base: b, ours: o, theirs: t });
			}
		}
		return { chain, over, accepted: false, edits: over.size > 0 ? edits : (old?.edits ?? []) };
	}

	/**
	 * After a pull: a merge waiting stops `sync()` before it commits (26: `blocked`, `review`), and
	 * a merge commit waits for `save()` when the workspace held more than the queue (sync/types.ts
	 * "History").
	 */
	waiting(): SyncOutcome | null {
		const c = this.#c;
		if (!c.merging()) return null;
		if (c.blocked !== null) return { kind: 'blocked', errors: c.review?.messages ?? [] };
		if (c.review) return { kind: 'review', review: c.review };
		return null;
	}

	/**
	 * The merge commit of a chain (queue.ts): queued by `sync()` itself when the workspace held
	 * nothing beyond the queue's last write; null once queued, else what stops the push.
	 */
	async mergeWrite(): Promise<SyncOutcome | null> {
		const c = this.#c;
		const stopped = this.waiting();
		if (stopped) return stopped;
		if (!this.#plain) return { kind: 'merged', commit: true };
		const check = await c.checked(c.d.workspace.snapshot().version);
		if (!check) return CANCELLED;
		if (!check.ok) {
			c.blocked = Math.max(check.errors.length, 1);
			return { kind: 'blocked', errors: check.errors };
		}
		const p = c.prepare(check);
		this.#plain = false;
		await c.enqueue(p, `${p.message.subject}\n\n${p.message.body}`.trimEnd());
		return null;
	}

	/** `resolve` (sync/types.ts; 8.3 "Apply and check"). */
	resolve(r: readonly Resolution[]): Promise<SyncOutcome> {
		const c = this.#c;
		return c.run(async () => {
			const s = c.stored;
			if (!s) return CANCELLED;
			if (!(await c.flushed())) return { kind: 'failed', error: c.storeFailure! };
			const choices = withChoices(s.choices, r);
			for (let attempt = 0; attempt < 3; attempt++) {
				const from = c.d.workspace.snapshot();
				const ours = textsOf(from);
				const before = c.github ? await c.checked(from.version) : null;
				if (before && before.version !== from.version) continue;
				const m = await this.#merge(from, s.theirs.files);
				if (c.d.workspace.snapshot().version !== from.version) continue;
				const ids = new Set(m.conflicts.map((x) => x.id));
				const kept = choices.filter((x) => ids.has(x.conflict));
				const next: StoredConflict = { ...s, choices: kept };
				await c.setStored(next);
				this.#show(next, m);
				const { isUnresolved, resolve } = await import('./merge');
				const files = m.conflicts.length === 0 ? m.files : resolve(m, kept);
				if (isUnresolved(files)) return { kind: 'conflict', conflicts: files.unresolved.length };
				const label = c.github ? U.mergedGitHub : U.mergedDisk;
				const a = applyTexts(c.d.workspace, from, files, label);
				if (a.kind === 'stale') continue;
				if (a.kind === 'clash') return this.#clash(a.paths);
				if (!(await c.flushed())) return { kind: 'failed', error: c.storeFailure! };
				const version = a.kind === 'applied' ? a.version : from.version;
				const merge = c.github
					? await this.#review(version, before, from, ours, s.theirs.files)
					: null;
				await c.setBase(this.#newBase(s.theirs, s.theirs.files, files, merge));
				await c.setStored(null);
				c.conflict = null;
				this.#plain = false;
				this.#done();
				if (!c.github) return { kind: 'merged', commit: c.changes > 0 };
				const after = await c.checked(version);
				if (!after) return CANCELLED;
				const stopped = this.waiting();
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
