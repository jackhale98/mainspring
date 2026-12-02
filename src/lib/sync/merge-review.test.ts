// SPDX-License-Identifier: GPL-2.0-or-later
// What a merge records before it is applied (merge-review.ts; phase-4.md 8.1 #1, 26): the pending
// mark, which a dying tab leaves for the next pull to take in again, and which counts it keeps.
// `reviewMerge` and `summarizeBase` need a runner and run in controller.merge.test.ts and
// controller.review.test.ts.
import { describe, expect, it } from 'vitest';
import type { StoredConflict, SyncBase } from '../storage/store-types';
import type { ScheduleCheck } from '../workspace/run-types';
import type { SyncCore } from './core';
import { oursCounts, pendingMerge } from './merge-review';

const theirs = (revision: string): StoredConflict['theirs'] =>
	({ revision, files: new Map([['plan.tjp', 'x\n']]) }) as unknown as StoredConflict['theirs'];

const base = (merge?: SyncBase['merge']): SyncBase =>
	({
		revision: 'r0',
		files: new Map([['plan.tjp', 'b\n']]),
		kept: new Set(),
		summary: null,
		merge,
	}) as unknown as SyncBase;

/** The two members `pendingMerge` uses; `sets` records every base it was asked to store. */
function core(b: SyncBase): { c: SyncCore; sets: SyncBase[] } {
	const sets: SyncBase[] = [];
	const c = {
		base: b,
		setBase: (next: SyncBase) => {
			sets.push(next);
			(c as { base: SyncBase }).base = next;
			return Promise.resolve();
		},
	} as unknown as SyncCore;
	return { c, sets };
}

describe('oursCounts', () => {
	const before = {
		record: { result: { diagnostics: [] } },
	} as unknown as ScheduleCheck;

	it('is the pending record’s counts when it is for the revision being merged', () => {
		const ours = new Map([['error:x', 2]]);
		const b = base({
			chain: null,
			over: new Map(),
			accepted: false,
			edits: [],
			pending: { revision: 'r1', theirs: theirs('r1'), ours },
		});
		expect(oursCounts(b, 'r1', before)).toBe(ours);
	});

	it('ignores a pending record of another revision, and has no counts without a check', () => {
		const b = base({
			chain: null,
			over: new Map(),
			accepted: false,
			edits: [],
			pending: { revision: 'r1', theirs: theirs('r1'), ours: new Map([['error:x', 2]]) },
		});
		expect(oursCounts(b, 'r2', null).size).toBe(0);
		expect(oursCounts(base(), 'r2', null).size).toBe(0);
	});
});

describe('pendingMerge', () => {
	it('stores the remote text and ours’ counts as pending, keeping what the merge already held', async () => {
		const { c, sets } = core(
			base({ chain: 'r0', over: new Map([['warning:y', 1]]), accepted: false, edits: [] }),
		);
		const ours = new Map([['error:x', 1]]);
		await pendingMerge(c, theirs('r1'), ours);
		expect(sets).toHaveLength(1);
		expect(sets[0]?.merge).toMatchObject({
			chain: 'r0',
			over: new Map([['warning:y', 1]]),
			pending: { revision: 'r1', ours },
		});
	});

	it('starts an empty record when the base had none, and stores nothing twice for one revision', async () => {
		const { c, sets } = core(base());
		await pendingMerge(c, theirs('r1'), new Map());
		expect(sets[0]?.merge).toMatchObject({ chain: null, accepted: false, edits: [] });
		await pendingMerge(c, theirs('r1'), new Map([['error:z', 9]]));
		expect(sets).toHaveLength(1);
		await pendingMerge(c, theirs('r2'), new Map());
		expect(sets).toHaveLength(2);
	});
});
