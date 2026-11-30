// SPDX-License-Identifier: GPL-2.0-or-later
// Every `SyncStatus` the controller shows, and how it gets there (phase-4.md 6.3, 22; sync/types.ts
// contract notes, the order): browser-only, saved, changes, working (saving, committing, pulling,
// checking), queued (offline, needs-access, retrying with backoff), conflict, blocked, review,
// needs-access, failed at the provider and at the store; and the order when several hold.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { storageError } from '../storage/types';
import { BrowserOnlyController } from './browser-only.svelte';
import { statusOf } from './controller.svelte';
import type { CoreView } from './core';
import { edited, PLAN } from './merge-testing';
import { BACKOFF_MS } from './queue';
import { DIR, engineMessage, syncRig, type Device } from './sync-testing';
import type { SyncStatus } from './types';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
	vi.useRealTimers();
});

async function device(
	kind: 'github' | 'folder' = 'github',
	o: Parameters<Awaited<ReturnType<typeof syncRig>>['device']>[0] = {},
) {
	const r = await syncRig(PLAN, kind);
	const d = await r.device(o);
	opened.push(d);
	return { r, d };
}

function watch(d: Device): SyncStatus[] {
	const seen: SyncStatus[] = [];
	d.c.onStatus((s) => seen.push(s));
	return seen;
}
const kinds = (seen: readonly SyncStatus[]) =>
	seen
		.map((s) =>
			s.kind === 'working' ? `working:${s.what}` : s.kind === 'queued' ? `queued:${s.why}` : s.kind,
		)
		.filter((k, i, a) => a[i - 1] !== k);

describe('the states (6.3)', () => {
	it('browser-only: a plan only in this browser shows its last autosave', () => {
		let keep: { kind: 'stored'; at: number | null } = { kind: 'stored', at: null };
		const c = new BrowserOnlyController(() => keep);
		expect(c.status).toEqual({ kind: 'browser-only', savedAt: null });
		keep = { kind: 'stored', at: 5 };
		// Not reactive without runes here: a new controller reads it.
		expect(new BrowserOnlyController(() => keep).status).toEqual({
			kind: 'browser-only',
			savedAt: 5,
		});
		expect(c.unsent).toBe(false);
		return c.save().then((o) => expect(o).toEqual({ kind: 'browser-only' }));
	});

	it('saved, changes, then working:saving and saved again (folder)', async () => {
		const { d } = await device('folder');
		const seen = watch(d);
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		d.c.core.recount();
		await d.c.save();
		expect(kinds(seen)).toEqual(['saved', 'changes', 'working:saving', 'saved']);
	});

	it('working:pulling, then a conflict', async () => {
		const { r, d } = await device();
		const seen = watch(d);
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		r.gh!.gh.commit('octo/plans', {
			files: {
				[`${DIR}/plan.tjp`]: edited(PLAN, {
					type: 'setAttr',
					task: 'x',
					attr: 'effort',
					value: '8d',
				})['plan.tjp']!,
			},
		});
		await d.c.sync();
		expect(kinds(seen)).toContain('working:pulling');
		expect(d.c.status).toEqual({ kind: 'conflict', conflicts: 1 });
	});

	it('queued:retrying with backoff after a server error, then saved on the retry', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { r, d } = await device();
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		// The provider tries a 5xx four times; then the queue waits and tries again.
		r.gh!.gh.failNext({ endpoint: 'createBlob', status: 502, times: 4 });
		const o = await d.c.save();
		expect(o).toEqual({ kind: 'queued', writes: 1, why: 'retrying' });
		const s = d.c.status;
		expect(s.kind === 'queued' && s.retryAt).toBeGreaterThan(0);
		await vi.advanceTimersByTimeAsync(BACKOFF_MS[0]);
		await vi.waitFor(() => expect(d.c.status.kind).toBe('saved'));
		expect(d.c.queue).toHaveLength(0);
	});

	it('queued:needs-access when the token is refused, and needs-access with nothing queued', async () => {
		const { r, d } = await device();
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		r.gh!.gh.expireToken('SECRET-test-token-7f3a9c');
		expect(await d.c.save()).toMatchObject({ kind: 'queued', why: 'needs-access' });
		expect(d.c.status).toMatchObject({ kind: 'queued', why: 'needs-access' });
		await d.c.discardQueued(d.c.queue[0]!.id);
		const o = await d.c.sync();
		expect(o.kind).toBe('needs-access');
		await vi.waitFor(() => expect(d.c.status.kind).toBe('needs-access'));
	});

	it('failed at the provider: a location that is gone', async () => {
		const { r, d } = await device();
		r.gh!.gh.failNext({ endpoint: 'ref', status: 404 });
		expect(await d.c.sync()).toMatchObject({ kind: 'failed', error: { kind: 'not-found' } });
		expect(d.c.status).toMatchObject({ kind: 'failed', where: 'provider' });
	});

	it('failed at the store: a commit never goes out while the text is not stored', async () => {
		const { r, d } = await device();
		const core = d.c.core as unknown as { d: object };
		core.d = { ...core.d, flush: () => Promise.resolve(false) };
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		expect(await d.c.save()).toMatchObject({ kind: 'failed' });
		expect(d.c.status).toMatchObject({ kind: 'failed', where: 'store' });
		expect(r.gh!.gh.requestsOf('createBlob')).toHaveLength(1);
	});

	it('blocked and review come from the newest result while a merge waits', async () => {
		const { r, d } = await device('github', {
			judge: (f) => ({
				messages: /priority 900[^]*depends !?t/.test(f['plan.tjp'] ?? '')
					? [engineMessage('warning', 'priority_inversion')]
					: [],
			}),
		});
		const seen = watch(d);
		d.type('plan.tjp', '  effort 3d\n', '  effort 3d\n  priority 900\n');
		r.gh!.gh.commit('octo/plans', {
			files: {
				[`${DIR}/plan.tjp`]: edited(PLAN, { type: 'addDepends', task: 'x', target: 't' })[
					'plan.tjp'
				]!,
			},
		});
		expect((await d.c.sync()).kind).toBe('review');
		expect(kinds(seen)).toContain('working:checking');
		expect(d.c.status).toEqual({ kind: 'review', warnings: 1 });
		flushSync();
	});
});

describe('the order (22)', () => {
	const view = (o: Partial<CoreView>): CoreView => ({
		working: null,
		conflict: null,
		review: null,
		blocked: null,
		failure: null,
		storeFailure: null,
		queue: [],
		wait: null,
		access: 'granted',
		changes: 0,
		revision: 'r',
		savedAt: 1,
		merging: false,
		mergeWaits: false,
		clashes: [],
		...o,
	});
	const err = storageError('server', 'x');
	const write = { id: 'w' } as never;

	it('a store failure outranks everything; then working, conflict, blocked, review, failure, queued, access, changes', () => {
		const all: Partial<CoreView> = {
			storeFailure: err,
			working: 'pulling',
			conflict: { merge: { conflicts: [{}] } } as never,
			blocked: 2,
			review: { blocks: false, messages: [{}] } as never,
			failure: err,
			queue: [write],
			access: 'prompt',
			changes: 3,
		};
		const order = [
			'failed',
			'working',
			'conflict',
			'blocked',
			'review',
			'failed',
			'queued',
			'needs-access',
			'changes',
			'saved',
		];
		const keys: Array<keyof CoreView> = [
			'storeFailure',
			'working',
			'conflict',
			'blocked',
			'review',
			'failure',
			'queue',
			'access',
			'changes',
		];
		let v = view(all);
		for (const [i, k] of keys.entries()) {
			expect(statusOf(v, true).kind, k).toBe(order[i]);
			v = { ...v, [k]: view({})[k] };
		}
		expect(statusOf(v, true).kind).toBe(order.at(-1));
	});

	it('a queue under a merge whose commit waits for save() is changes, not a retry', () => {
		expect(statusOf(view({ queue: [write], mergeWaits: true }), true)).toEqual({
			kind: 'changes',
			files: 1,
		});
		expect(
			statusOf(
				view({ queue: [write], mergeWaits: true, wait: { why: 'offline', retryAt: 1 } }),
				true,
			),
		).toMatchObject({ kind: 'queued', why: 'offline' });
	});

	it('a queue waits for the network offline, else retries', () => {
		expect(statusOf(view({ queue: [write] }), false)).toMatchObject({ why: 'offline' });
		expect(statusOf(view({ queue: [write] }), true)).toMatchObject({ why: 'retrying' });
		expect(statusOf(view({ queue: [write], access: 'signed-out' }), true)).toMatchObject({
			why: 'needs-access',
		});
	});
});
