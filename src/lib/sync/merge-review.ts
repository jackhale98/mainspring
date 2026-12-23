// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a merge records, and the base's summary (phase-4.md 6.5, 26; sync/types.ts "Needs review").
 * Part of the controller (core.ts, merge-flow.ts).
 *
 * - **`pendingMerge`**: before remote text is applied, the base records it as pending
 *   (`StoredMerge.pending`: the remote revision and text, ours' message counts). When the tab dies
 *   or the store refuses before the base moves, the next pull takes that revision in again first
 *   (merge-flow.ts), and counts what is new against ours as it was (T7 review C1, limit a).
 * - **`reviewMerge`**: the `StoredMerge` the new base carries: the chain of a queue, and the message
 *   keys the merged schedule has beyond what the two sides bring together (check.ts, floored), each
 *   with what it allows; both sides' edits when something is over.
 * - **`summarizeBase`**: a base with no summary, while the workspace holds exactly its text, takes
 *   the summary of the runner's check of that text (T7 review M2), so the next message has a
 *   "before".
 */
import type { StoredConflict, StoredMerge, SyncBase } from '../storage/store-types';
import type { ScheduleCheck } from '../workspace/run-types';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { countsOf, overOf } from './check';
import { summarize } from './commit-message';
import type { SyncCore } from './core';
import { changedPaths, textsOf, type Texts } from './queue';
import type { ReviewEdit } from './types';

/** A merge with nothing to review. */
export const EMPTY: StoredMerge = { chain: null, over: new Map(), accepted: false, edits: [] };

/** Ours' counts for a merge of `revision`: the pending record's, else `before`'s. */
export function oursCounts(
	base: SyncBase,
	revision: string,
	before: ScheduleCheck | null,
): ReadonlyMap<string, number> {
	const pending = base.merge?.pending;
	if (pending && pending.revision === revision) return pending.ours;
	return before?.record ? countsOf(before.record.result) : new Map();
}

/** Marks a merge of `revision` as about to be applied (module comment). */
export async function pendingMerge(
	c: SyncCore,
	theirs: StoredConflict['theirs'],
	ours: ReadonlyMap<string, number>,
): Promise<void> {
	if (c.base.merge?.pending?.revision === theirs.revision) return;
	await c.setBase({
		...c.base,
		merge: { ...(c.base.merge ?? EMPTY), pending: { revision: theirs.revision, theirs, ours } },
	});
}

/** The record a merged base carries (module comment). */
export async function reviewMerge(
	c: SyncCore,
	version: number,
	mine: ReadonlyMap<string, number>,
	from: WorkspaceSnapshot,
	ours: Texts,
	theirs: Texts,
): Promise<StoredMerge> {
	const base = c.base.files;
	const old = c.base.merge;
	const chain = c.queue.length > 0 ? (old?.chain ?? c.base.revision) : null;
	const over = new Map(old?.over ?? []);
	const after = await c.checked(version);
	const counts = after.record ? countsOf(after.record.result) : new Map<string, number>();
	if (counts.size > 0) {
		const record = (f: Texts) => Object.fromEntries(f);
		const [t, b] = await Promise.all([
			c.d.runner.scheduleOther(record(theirs), from.entry, c.abort.signal),
			c.d.runner.scheduleOther(record(base), from.entry, c.abort.signal),
		]);
		c.live();
		const found = overOf(counts, mine, t && countsOf(t), b && countsOf(b));
		for (const [k, n] of found) over.set(k, Math.min(n, over.get(k) ?? n));
	}
	const edits: ReviewEdit[] = [];
	if (over.size > 0) {
		for (const file of [...new Set([...base.keys(), ...ours.keys(), ...theirs.keys()])].sort()) {
			const [b, o, t] = [base.get(file) ?? null, ours.get(file) ?? null, theirs.get(file) ?? null];
			if (o !== b || t !== b) edits.push({ file, base: b, ours: o, theirs: t });
		}
	}
	return { chain, over, accepted: false, edits: over.size > 0 ? edits : (old?.edits ?? []) };
}

/** A base without a summary takes the check of its own text (module comment). */
export async function summarizeBase(c: SyncCore): Promise<void> {
	if (c.base.summary !== null || c.queue.length > 0) return;
	const snap = c.d.workspace.snapshot();
	if (changedPaths(textsOf(snap), c.base.files).length > 0) return;
	const check = await c.checked(snap.version);
	if (!check.record || c.base.summary !== null) return;
	if (changedPaths(textsOf(check.snapshot), c.base.files).length > 0) return;
	await c.setBase({
		...c.base,
		summary: summarize(check.record.result, c.indexOf(check), check.snapshot.files),
	});
}
