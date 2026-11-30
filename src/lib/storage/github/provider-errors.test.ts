// SPDX-License-Identifier: GPL-2.0-or-later
// Every error mapping through the GitHub provider (types.ts `StorageError`; endpoints.ts
// "Statuses"; errors.ts; phase-4.md 13.1 "401 (expired, refresh), 403 and 429 (rate limit), 422
// (moved), network failure"), on the fake GitHub: `head` and `read` reject with a StorageFailure,
// `write` resolves `failed`, never with the token in it; an aborted call rejects with its reason.
import { describe, expect, it } from 'vitest';
import type { FailSpec, FakeEndpoint } from '../../../../tests/fakes/github';
import { bytes, githubRig, TOKEN, type GitHubRig } from '../testing/github-rig';
import { isStorageFailure, type StorageError, type StorageErrorKind } from '../types';

const PLAN = { 'plan.tjp': 'project p "P" 2026-01-05 +1m\n', 'a.tji': 'task a "A"\n' };

async function seeded(o: Parameters<typeof githubRig>[0] = {}) {
	const r = githubRig(o);
	r.gh.seedRepo({ owner: 'octo', name: 'plans', files: PLAN });
	const account = await r.signIn();
	r.gh.clearRequests();
	return { ...r, account, loc: r.loc(account), base: r.gh.head('octo/plans') ?? '' };
}

type Rig = Awaited<ReturnType<typeof seeded>>;

async function readError(r: Rig): Promise<StorageError> {
	const e = await r.client.provider.read(r.loc).then(
		() => null,
		(x: unknown) => x,
	);
	if (!isStorageFailure(e)) throw new Error(`read did not fail as storage: ${String(e)}`);
	expect(JSON.stringify(e.error) + e.message + String(e.stack)).not.toContain(TOKEN);
	return e.error;
}

async function writeError(r: Rig): Promise<StorageError> {
	const w = await r.client.provider.write(r.loc, {
		base: r.base,
		files: new Map([['plan.tjp', bytes('changed\n')]]),
		message: 'm',
	});
	if (w.status !== 'failed') throw new Error(`write did not fail: ${JSON.stringify(w)}`);
	expect(JSON.stringify(w)).not.toContain(TOKEN);
	return w.error;
}

const fails =
	(endpoint: FakeEndpoint, status: number, more: Partial<FailSpec> = {}) =>
	(r: Pick<GitHubRig, 'gh'>) =>
		r.gh.failNext({ endpoint, status, times: 9, ...more });

/** [what, arrange, read's kind, write's kind (null: a write makes no such call, and is written)]. */
const TABLE: [
	string,
	(r: Pick<GitHubRig, 'gh'>) => void,
	StorageErrorKind,
	StorageErrorKind | null,
][] = [
	['offline', (r) => r.gh.setOffline(true), 'offline', 'offline'],
	['ref 403 (no rate-limit headers)', fails('ref', 403), 'permission', null],
	['commit 404', fails('commit', 404), 'not-found', 'not-found'],
	['tree 403', fails('tree', 403), 'permission', 'permission'],
	['tree 500, tried four times', fails('tree', 500), 'server', 'server'],
	['blob 502, tried four times', fails('blob', 502), 'server', null],
	['tree 422', fails('tree', 422), 'server', 'server'],
	['tree 409 (empty)', fails('tree', 409), 'not-found', 'not-found'],
	['tree 401 twice (a pasted token)', fails('tree', 401), 'auth', 'auth'],
	[
		'tree 429 retry-after 900',
		(r) => r.gh.rateLimited({ endpoint: 'tree', status: 429, retryAfter: 900, times: 9 }),
		'rate-limited',
		'rate-limited',
	],
	[
		'tree 403 primary limit',
		(r) => r.gh.rateLimited({ endpoint: 'tree', times: 9 }),
		'rate-limited',
		'rate-limited',
	],
	['token exhausted', (r) => r.gh.exhaustRateLimit(TOKEN), 'rate-limited', 'rate-limited'],
	['token revoked', (r) => r.gh.expireToken(TOKEN), 'auth', 'auth'],
];

describe('every error mapping (13.1)', () => {
	it.each(TABLE)('%s: read is %s, write is %s', async (_what, arrange, readKind, writeKind) => {
		const r1 = await seeded();
		arrange(r1);
		expect((await readError(r1)).kind).toBe(readKind);
		const r2 = await seeded();
		arrange(r2);
		if (writeKind !== null) expect((await writeError(r2)).kind).toBe(writeKind);
		else
			expect(
				(
					await r2.client.provider.write(r2.loc, {
						base: r2.base,
						files: new Map([['plan.tjp', bytes('x')]]),
						message: 'm',
					})
				).status,
			).toBe('written');
	});

	it('write steps: createBlob 403 (a read-only token), createTree 422, createCommit 404, updateRef 403', async () => {
		const ro = githubRig();
		ro.gh.seedRepo({ owner: 'octo', name: 'plans', files: PLAN });
		ro.gh.seedRepo({ owner: 'octo', name: 'other', files: PLAN });
		const account = await ro.signIn(TOKEN, { repos: ['octo/other'] });
		ro.gh.addToken(TOKEN, { login: 'octo', contents: 'read', repos: ['octo/plans'] });
		const w = await ro.client.provider.write(ro.loc(account), {
			base: ro.gh.head('octo/plans') ?? '',
			files: new Map([['plan.tjp', bytes('x')]]),
			message: 'm',
		});
		expect(w).toMatchObject({ status: 'failed', error: { kind: 'permission' } });
		for (const [endpoint, status, kind] of [
			['createTree', 422, 'server'],
			['createCommit', 404, 'not-found'],
			['updateRef', 403, 'permission'],
			['createBlob', 500, 'server'],
		] as const) {
			const r = await seeded();
			r.gh.failNext({ endpoint, status, times: 9 });
			expect((await writeError(r)).kind, endpoint).toBe(kind);
			expect(r.gh.head('octo/plans')).toBe(r.base);
		}
	});

	it('rate-limited carries when to try again', async () => {
		const r = await seeded();
		r.gh.rateLimited({ endpoint: 'ref', status: 429, retryAfter: 900 });
		expect(await readError(r)).toEqual({
			kind: 'rate-limited',
			retryAfterMs: 900_000,
			detail: 'net: secondary rate limit',
		});
	});

	it('a short secondary limit is waited out on the fake clock, and the read goes on', async () => {
		const r = await seeded();
		r.gh.rateLimited({ endpoint: 'blob', retryAfter: 20 });
		const s = await r.client.provider.read(r.loc);
		expect(s.files.size).toBe(2);
		expect(r.slept).toContain(20_000);
	});

	it('head rejects as read does, and is null only for a branch or repository that is not there', async () => {
		const r = await seeded();
		r.gh.failNext({ endpoint: 'ref', status: 403 });
		await expect(r.client.provider.head(r.loc)).rejects.toMatchObject({
			error: { kind: 'permission' },
		});
		expect(await r.client.provider.head({ ...r.loc, repo: 'missing' })).toBeNull();
	});

	it('an aborted call rejects with its reason; a write too', async () => {
		const r = await seeded();
		const c = new AbortController();
		c.abort(new Error('closed'));
		await expect(r.client.provider.head(r.loc, c.signal)).rejects.toThrow('closed');
		await expect(r.client.provider.read(r.loc, c.signal)).rejects.toThrow('closed');
		const hold = r.gh.hold({ endpoint: 'createCommit' });
		const d = new AbortController();
		const w = r.client.provider.write(
			r.loc,
			{ base: r.base, files: new Map([['plan.tjp', bytes('x')]]), message: 'm' },
			d.signal,
		);
		await hold.arrived;
		d.abort(new Error('closed during'));
		await expect(w).rejects.toThrow('closed during');
		hold.release();
		expect(r.gh.head('octo/plans')).toBe(r.base);
	});

	it('the request log never carries the token in a URL', async () => {
		const r = await seeded();
		await r.client.provider.read(r.loc);
		await r.client.provider.write(r.loc, {
			base: r.base,
			files: new Map([['plan.tjp', bytes('x')]]),
			message: 'm',
		});
		expect(r.gh.requests.length).toBeGreaterThan(5);
		for (const q of r.gh.requests) {
			expect(q.url).not.toContain(TOKEN);
			expect(JSON.stringify(q.body ?? null)).not.toContain(TOKEN);
		}
		for (const l of r.logs) expect(l).not.toContain(TOKEN);
	});
});
