// SPDX-License-Identifier: GPL-2.0-or-later
// The queue's rules (queue.ts; phase-4.md 7.3, 18.10): what a write holds, the base after one,
// the chain under a merge, backoff, and what a failure waits for.
import { describe, expect, it } from 'vitest';
import type { PendingWrite, SyncBase } from '../storage/store-types';
import { storageError } from '../storage/types';
import {
	backoff,
	BACKOFF_MS,
	baseAfter,
	bytesOf,
	changedPaths,
	followed,
	newWriteId,
	splitChain,
	waitOf,
} from './queue';

const base: SyncBase = {
	revision: 'r0',
	files: new Map([
		['plan.tjp', 'a'],
		['old.tji', 'kept'],
		['bad.tji', '�'],
	]),
	lossy: new Set(['bad.tji']),
	kept: new Set(['old.tji']),
	summary: null,
	merge: null,
};
const write = (id: string, b: string, files: Record<string, string>): PendingWrite => ({
	id,
	createdAt: 0,
	base: b,
	files: new Map(Object.entries(files)),
	changed: new Set(),
	message: id,
	summary: null,
	checkedVersion: 0,
});

describe('what a write holds', () => {
	it('is every file that differs from the text followed, added ones too, never an unchanged one', () => {
		const files = new Map([
			['plan.tjp', 'b'],
			['old.tji', 'kept'],
			['bad.tji', '�'],
			['new.tji', ''],
		]);
		expect(changedPaths(files, base.files)).toEqual(['new.tji', 'plan.tjp']);
		expect([...bytesOf(files, ['plan.tjp', 'gone'])].map(([p, b]) => [p, [...b]])).toEqual([
			['plan.tjp', [98]],
		]);
	});

	it('follows the last queued write, else the base', () => {
		expect(followed(base, [])).toBe(base.files);
		const w = write('w', 'r0', { 'plan.tjp': 'z' });
		expect(followed(base, [w])).toBe(w.files);
	});

	it('the base after a write: written text, no longer kept or lossy, the merge ended', () => {
		const files = new Map([
			['old.tji', 'changed'],
			['bad.tji', 'fixed'],
		]);
		const b = baseAfter(
			{ ...base, merge: { chain: 'r0', over: new Map(), accepted: false, edits: [] } },
			'r1',
			files,
			['old.tji', 'bad.tji'],
			null,
		);
		expect(b.revision).toBe('r1');
		expect(b.files.get('old.tji')).toBe('changed');
		expect(b.files.get('plan.tjp')).toBe('a');
		expect(b.kept.size).toBe(0);
		expect(b.lossy.size).toBe(0);
		expect(b.merge).toBeNull();
	});
});

describe('the chain (18.10)', () => {
	it('is the writes queued before a merge; the rest go after it', () => {
		const q = [write('a', 'r0', {}), write('b', 'r0', {}), write('c', 'h', {})];
		expect(splitChain({ ...base, revision: 'h' }, q)).toEqual({ chain: [], rest: q });
		const merging = {
			...base,
			revision: 'h',
			merge: { chain: 'r0', over: new Map(), accepted: false, edits: [] },
		};
		const s = splitChain(merging, q);
		expect(s.chain.map((w) => w.id)).toEqual(['a', 'b']);
		expect(s.rest.map((w) => w.id)).toEqual(['c']);
	});
});

describe('waiting (7.3)', () => {
	it('backs off 5 s, 30 s, 2 min, then 10 min; a longer retry-after wins', () => {
		expect([0, 1, 2, 3, 4, 9].map((n) => backoff(n))).toEqual([...BACKOFF_MS, 600_000, 600_000]);
		expect(backoff(0, storageError('rate-limited', 'x', 60_000))).toBe(60_000);
	});

	it('waits for the network, for access, or retries; other failures are failures', () => {
		expect(waitOf(storageError('offline', ''))).toBe('offline');
		expect(waitOf(storageError('auth', ''))).toBe('needs-access');
		expect(waitOf(storageError('permission', ''))).toBe('needs-access');
		expect(waitOf(storageError('rate-limited', ''))).toBe('retrying');
		expect(waitOf(storageError('server', ''))).toBe('retrying');
		for (const k of ['not-found', 'too-large', 'quota', 'unsupported', 'not-owner'] as const) {
			expect(waitOf(storageError(k, ''))).toBe('failed');
		}
	});

	it('gives each write its own id', () => {
		expect(newWriteId(1)).not.toBe(newWriteId(1));
	});
});
