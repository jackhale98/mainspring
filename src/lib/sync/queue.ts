// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The sync queue's rules (phase-4.md 6.2, 7.3, 8.1, 18.10; sync/types.ts "What a write holds",
 * "History"): pure helpers for the controller (controller.svelte.ts).
 *
 * - **What a write holds**: every file whose text differs from the text it follows (the base's, or
 *   the queued write before it), added files included; a file whose text equals it never.
 * - **The chain** (18.10): with a merge waiting (`SyncBase.merge.chain`), the writes queued before
 *   the merge (their `base` is not the base's revision) go out as a chain of commits on that
 *   revision, and the first write queued after it is the merge commit, on the base with both
 *   parents. Without one, every write goes out in turn on the base, a fast-forward each.
 * - **Backoff** (7.3): 5 s, 30 s, 2 min, then every 10 min; a `retry-after` wins when longer.
 */
import { encodePlanFile } from '../storage/codec';
import type { PendingWrite, SyncBase } from '../storage/store-types';
import type { StorageError, WorkspacePath } from '../storage/types';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import type { ScheduleSummary, SyncOutcome } from './types';

export type Texts = ReadonlyMap<WorkspacePath, string>;

export const CANCELLED: SyncOutcome = { kind: 'cancelled' };

/** The texts of a snapshot. */
export function textsOf(s: WorkspaceSnapshot): Map<WorkspacePath, string> {
	const out = new Map<WorkspacePath, string>();
	for (const [p, f] of s.files) out.set(p, f.text.toString());
	return out;
}

/** The paths of `files` whose text differs from `ref`'s (added ones too), sorted. */
export function changedPaths(files: Texts, ref: Texts): WorkspacePath[] {
	const out: WorkspacePath[] = [];
	for (const [p, t] of files) if (ref.get(p) !== t) out.push(p);
	return out.sort();
}

/** The text the next write follows: the last queued write's, else the base's. */
export function followed(base: SyncBase, queue: readonly PendingWrite[]): Texts {
	return queue.at(-1)?.files ?? base.files;
}

/** The bytes of `paths` in `files` (`WriteRequest.files`). */
export function bytesOf(
	files: Texts,
	paths: Iterable<WorkspacePath>,
): Map<WorkspacePath, Uint8Array> {
	const out = new Map<WorkspacePath, Uint8Array>();
	for (const p of paths) {
		const t = files.get(p);
		if (t !== undefined) out.set(p, encodePlanFile(t));
	}
	return out;
}

let serial = 0;

/** A queued write's id, unique in its plan's queue. */
export function newWriteId(now: number): string {
	const rand =
		typeof globalThis.crypto?.randomUUID === 'function'
			? globalThis.crypto.randomUUID().slice(0, 8)
			: String(++serial);
	return `w-${now.toString(36)}-${rand}`;
}

/**
 * The base after `written` files of `files` were written as `revision` (a commit, or a folder
 * save): their text is the provider's now, they are no longer kept or lossy, and a merge that was
 * waiting is written (it ends).
 */
export function baseAfter(
	base: SyncBase,
	revision: string,
	files: Texts,
	written: Iterable<WorkspacePath>,
	summary: ScheduleSummary | null,
): SyncBase {
	const next = new Map(base.files);
	const kept = new Set(base.kept);
	const lossy = new Set(base.lossy);
	for (const p of written) {
		const t = files.get(p);
		if (t === undefined) continue;
		next.set(p, t);
		kept.delete(p);
		lossy.delete(p);
	}
	return { revision, files: next, lossy, kept, summary, merge: null };
}

/** The writes of the chain and the rest (module comment), in queue order. */
export function splitChain(
	base: SyncBase,
	queue: readonly PendingWrite[],
): { readonly chain: readonly PendingWrite[]; readonly rest: readonly PendingWrite[] } {
	if (!base.merge?.chain) return { chain: [], rest: queue };
	return {
		chain: queue.filter((w) => w.base !== base.revision),
		rest: queue.filter((w) => w.base === base.revision),
	};
}

export const BACKOFF_MS = [5_000, 30_000, 120_000, 600_000] as const;

/** How long to wait before attempt `n` (0 is the first retry), or `error`'s `retryAfterMs`. */
export function backoff(n: number, error: StorageError | null = null): number {
	const step = BACKOFF_MS[Math.min(n, BACKOFF_MS.length - 1)] ?? 600_000;
	return Math.max(step, error?.retryAfterMs ?? 0);
}

/** What a failed write means for the queue: wait for the network, for access, or retry later. */
export function waitOf(e: StorageError): 'offline' | 'needs-access' | 'retrying' | 'failed' {
	switch (e.kind) {
		case 'offline':
			return 'offline';
		case 'auth':
		case 'permission':
			return 'needs-access';
		case 'rate-limited':
		case 'server':
			return 'retrying';
		default:
			return 'failed';
	}
}
