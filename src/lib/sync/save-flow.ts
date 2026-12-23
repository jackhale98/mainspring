// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Saving (phase-4.md 6.5, 18.6, 18.9, 18.11; sync/types.ts): part of the controller (core.ts).
 *
 * - **Folder**: writes the changed files at once, never waiting for a check. `moved` reads the
 *   folder, merges by text (never by revision: a folder's `moved.head` can be the base's) and
 *   writes again. Invalid bytes ask first (`confirm`).
 * - **GitHub**: waits for the runner's check of the version now, then queues a write of exactly that
 *   snapshot (stored first, 8.1 #1) with its summary and generated message, then pushes the queue.
 *   Engine errors on an ordinary commit and invalid bytes ask (`confirm`); a merge not yet written
 *   cannot be committed unless it schedules (`blocked`), and new warnings wait for one tap
 *   (`review`, phase-4.md 26).
 * - **OneDrive and Dropbox** are saved by cloud-flow.ts.
 * - **`anyway`** confirms what the last `confirm` named for that version (or the review shown).
 */
import type { PendingWrite } from '../storage/store-types';
import { storageError, type WorkspacePath } from '../storage/types';
import { syncStrings } from '../strings-sync';
import type { ScheduleCheck } from '../workspace/run-types';
import { closable, type Closable } from './closes';
import { commitMessage, messageText, summarize } from './commit-message';
import type { SyncCore } from './core';
import {
	baseAfter,
	bytesOf,
	changedPaths,
	newWriteId,
	splitChain,
	textsOf,
	type Texts,
} from './queue';
import type { SaveOptions, ScheduleSummary, SyncOutcome } from './types';

const M = syncStrings.message;
const failed = (error: import('../storage/types').StorageError): SyncOutcome => ({
	kind: 'failed',
	error,
});

/** What a write of a checked version would hold, and the message it would carry. */
export interface Prepared {
	readonly check: ScheduleCheck;
	readonly files: Texts;
	readonly changed: readonly WorkspacePath[];
	readonly summary: ScheduleSummary | null;
	readonly message: { readonly subject: string; readonly body: string };
	readonly merge: boolean;
	/** The write is the merge commit (a chain waits under it). */
	readonly mergeCommit: boolean;
	/** The issues it could close (closes.ts). */
	readonly closable: readonly Closable[];
}

export class SaveFlow {
	readonly #c: SyncCore;
	/** What the last `confirm` named: `save({ anyway })` confirms it for that version. */
	#asked: { version: number; errors: number; lossy: ReadonlySet<string>; review: number } | null =
		null;

	constructor(core: SyncCore) {
		this.#c = core;
	}

	/** The flow of `save()` (module comment). */
	save(o: SaveOptions): Promise<SyncOutcome> {
		return this.#c.traits.commits ? this.#saveGitHub(o) : this.#saveFolder(o);
	}

	/** The lossy files among `changed` (18.11). */
	lossyOf(changed: readonly WorkspacePath[]): WorkspacePath[] {
		const c = this.#c;
		return changed.filter((p) => c.base.lossy.has(p) || (c.d.lossy?.has(p) ?? false));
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
		const c = this.#c;
		if (c.conflict) return { kind: 'conflict', conflicts: c.conflict.merge.conflicts.length };
		await c.flushed();
		for (let attempt = 0; attempt < 4; attempt++) {
			const snap = c.d.workspace.snapshot();
			const files = textsOf(snap);
			const changed = changedPaths(files, c.base.files);
			if (changed.length === 0) {
				c.savedAt = c.now();
				return { kind: 'synced', revision: c.base.revision, pulled: attempt > 0, pushed: 0 };
			}
			const lossy = this.lossyOf(changed);
			if (lossy.length > 0 && !this.#confirmed(o, snap.version, 0, lossy, 0)) {
				this.#asked = { version: snap.version, errors: 0, lossy: new Set(lossy), review: 0 };
				return { kind: 'confirm', version: snap.version, errors: [], lossy };
			}
			const access = await c.d.provider.access(c.d.location);
			c.live();
			c.access = access;
			if (access !== 'granted') return { kind: 'needs-access', access };
			c.setWorking('saving');
			const r = await c.d.provider.write(
				c.d.location,
				{ base: c.base.revision, files: bytesOf(files, changed), message: null },
				c.abort.signal,
			);
			c.live();
			if (r.status === 'written') {
				await c.setBase(baseAfter(c.base, r.revision, files, changed, null));
				c.failure = null;
				c.savedAt = c.now();
				return { kind: 'synced', revision: r.revision, pulled: attempt > 0, pushed: 1 };
			}
			if (r.status === 'failed') return c.pushes.failedProvider(r.error);
			// Moved: read the folder and merge by text (types.ts contract notes T5), then again.
			c.setWorking('pulling');
			const theirs = await c.merges.readFolder();
			c.live();
			const taken = await c.merges.take(theirs);
			if (taken.kind !== 'clean') return taken.outcome;
		}
		return failed(storageError('server', 'folder: moved again and again'));
	}

	/** What a write of `check`'s snapshot holds (module comment; sync/types.ts "What a write holds"). */
	prepare(check: ScheduleCheck): Prepared {
		const c = this.#c;
		const files = textsOf(check.snapshot);
		const { chain, rest } = splitChain(c.base, c.queue);
		const mergeCommit = chain.length > 0 && rest.length === 0;
		const changed = changedPaths(files, c.followed());
		const summary = check.record
			? summarize(check.record.result, c.indexOf(check), check.snapshot.files)
			: null;
		const before = mergeCommit
			? (chain.at(-1)?.summary ?? null)
			: (c.queue.at(-1)?.summary ?? c.base.summary);
		const generated = summary
			? commitMessage(before, summary, changed)
			: { subject: M.edit(changed), body: '' };
		const message = mergeCommit ? { subject: M.merge, body: messageText(generated) } : generated;
		const at = c.d.location;
		const index = check.record ? c.indexOf(check) : null;
		return {
			check,
			files,
			changed,
			summary,
			message,
			merge: c.merging(),
			mergeCommit,
			closable:
				index && at.kind === 'github'
					? closable(before, summary, index, `${at.owner}/${at.repo}`)
					: [],
		};
	}

	async #saveGitHub(o: SaveOptions): Promise<SyncOutcome> {
		const c = this.#c;
		if (c.conflict) return { kind: 'conflict', conflicts: c.conflict.merge.conflicts.length };
		c.setWorking('committing');
		if (!(await c.flushed())) return failed(c.storeFailure!);
		const at = c.d.workspace.snapshot().version;
		if (o.version !== undefined && at !== o.version) return { kind: 'changed', version: at };
		const check = await c.checked(at);
		if (o.version !== undefined && check.version !== o.version) {
			return { kind: 'changed', version: check.version };
		}
		const p = c.prepare(check);
		const m = c.base.merge;
		let reviewed = 0;
		if (p.merge && m) {
			if (!check.ok) {
				c.blocked = Math.max(check.errors.length, 1);
				return { kind: 'blocked', errors: check.errors };
			}
			const v = check.record ? c.reviewOf(check.record, m.over, m.edits) : null;
			if (v?.blocks) {
				c.blocked = Math.max(v.messages.length, 1);
				return { kind: 'blocked', errors: v.messages };
			}
			if (v && !m.accepted) {
				reviewed = v.messages.length;
				// One tap (26): `anyway` accepts the review shown (from `sync()` or a reload) or the
				// one this call answered, for the same version and no more warnings.
				const shown = c.review;
				const seen =
					o.anyway === true &&
					shown !== null &&
					shown.version === check.version &&
					reviewed <= shown.messages.length;
				if (!seen && !this.#confirmed(o, check.version, 0, [], reviewed)) {
					this.#asked = { version: check.version, errors: 0, lossy: new Set(), review: reviewed };
					c.review = v;
					return { kind: 'review', review: v };
				}
				await c.setBase({ ...c.base, merge: { ...m, accepted: true } });
			}
		}
		if (p.changed.length === 0 && !p.mergeCommit) return c.push(false);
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
		await c.enqueue(p, o.message ?? messageText(p.message));
		return c.push(false);
	}

	/** Stores a write of `p` in the queue (8.1 #1: before any network write). */
	async enqueue(p: Prepared, message: string): Promise<void> {
		const c = this.#c;
		const w: PendingWrite = {
			id: newWriteId(c.now()),
			createdAt: c.now(),
			base: c.base.revision,
			files: p.files,
			changed: new Set(p.changed),
			message,
			summary: p.summary,
			checkedVersion: p.check.version,
		};
		await c.keep(() => c.d.store.enqueue(c.d.id, w));
		c.queue = [...c.queue, w];
		c.recount();
	}
}
