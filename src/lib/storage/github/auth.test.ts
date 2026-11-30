// SPDX-License-Identifier: GPL-2.0-or-later
// App tokens and their refresh (auth.ts; phase-4.md 10.1, 18.2) on the fake GitHub and its clock:
// refreshed before they expire and once on a 401, the refresh token rotated and kept where it was,
// one refresh at a time, a reused refresh token signs the account out unless another tab rotated
// it, offline keeps a token that still works, and sign out deletes the record.
import { describe, expect, it } from 'vitest';
import type { Approval } from '../../../../tests/fakes/github';
import { createGitHubClient } from './github-client';
import { githubRig, type GitHubRig } from '../testing/github-rig';
import { REFRESH_MARGIN_MS } from './auth';

async function appSignIn(r: GitHubRig, keep: 'device' | 'session' = 'device', a: Approval = {}) {
	const flow = await r.client.auth.startDeviceFlow();
	r.gh.device.approve({ login: 'octo', ...a });
	const out = await flow.wait({ keep });
	if (out.status !== 'signed-in') throw new Error(JSON.stringify(out));
	r.gh.clearRequests();
	return out.account.account;
}

/** A refresh asked of the relay, as the fake recorded it. */
const refreshes = (r: GitHubRig) =>
	r.gh
		.requestsOf('accessToken')
		.filter((x) => (x.body as { grant_type: string }).grant_type === 'refresh_token');

describe('app tokens (18.2)', () => {
	it('uses the token as it is while it is not due', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		const c = await r.client.store.get(account);
		r.gh.clock.advance(8 * 3_600_000 - REFRESH_MARGIN_MS - 1000);
		expect(await r.client.auth.token(account)).toBe(c?.token);
		expect(refreshes(r)).toHaveLength(0);
	});

	it('refreshes before expiry and rotates the refresh token; the old one no longer works', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		const before = await r.client.store.get(account);
		r.gh.clock.advance(8 * 3_600_000 - REFRESH_MARGIN_MS + 1000);
		const token = await r.client.auth.token(account);
		const after = await r.client.store.get(account);
		expect(token).not.toBe(before?.token);
		expect(after?.token).toBe(token);
		expect(after?.refreshToken).not.toBe(before?.refreshToken);
		expect(after?.expiresAt).toBe(r.gh.clock.now() + 28_800_000);
		expect(refreshes(r)).toHaveLength(1);
		expect((refreshes(r)[0]!.body as { refresh_token: string }).refresh_token).toBe(
			before?.refreshToken,
		);
		// The new token works; the old refresh token is spent.
		expect((await r.client.listing.repos(account)).length).toBeGreaterThanOrEqual(0);
		const reuse = await r.gh.fetch(`${r.gh.relayOrigin}/github/login/oauth/access_token`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				client_id: r.gh.clientId,
				refresh_token: before?.refreshToken,
				grant_type: 'refresh_token',
			}),
		});
		expect(await reuse.json()).toEqual({ error: 'bad_refresh_token' });
	});

	it('refreshes once on a 401 and tries again; a second 401 is auth', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': 'x\n' } });
		const account = await appSignIn(r);
		const loc = r.loc(account);
		const old = (await r.client.store.get(account))?.token ?? '';
		r.gh.expireToken(old);
		expect(await r.client.provider.head(loc)).toBe(r.gh.head('octo/plans'));
		expect(refreshes(r)).toHaveLength(1);
		expect(r.gh.requestsOf('ref').map((x) => [x.status, x.token === old])).toEqual([
			[401, true],
			[200, false],
		]);
		r.gh.failNext({ endpoint: 'ref', status: 401, times: 2 });
		await expect(r.client.provider.head(loc)).rejects.toMatchObject({ error: { kind: 'auth' } });
		expect(refreshes(r)).toHaveLength(2);
	});

	it('a pasted token is never refreshed: a 401 is auth', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': 'x\n' } });
		const account = await r.signIn();
		const loc = r.loc(account);
		r.gh.expireToken((await r.client.store.get(account))?.token ?? '');
		await expect(r.client.provider.read(loc)).rejects.toMatchObject({ error: { kind: 'auth' } });
		expect(r.gh.requestsOf('accessToken')).toHaveLength(0);
		expect(await r.client.provider.requestAccess(loc)).toBe('signed-out');
	});

	it('a pasted token whose known expiry has passed is not usable (review item 8)', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': 'x\n' } });
		const account = await r.signIn();
		const c = await r.client.store.get(account);
		if (!c) throw new Error('no credential');
		await r.client.store.put({ ...c, expiresAt: r.gh.clock.now() + 1000 }, 'device');
		expect(await r.client.auth.usable(account)).toBe(true);
		r.gh.clock.advance(2000);
		expect(await r.client.auth.usable(account)).toBe(false);
		expect(await r.client.provider.access(r.loc(account))).toBe('signed-out');
	});

	it('one refresh at a time, whoever asks', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		r.gh.clock.advance(8 * 3_600_000);
		const tokens = await Promise.all([1, 2, 3].map(() => r.client.auth.token(account)));
		expect(new Set(tokens).size).toBe(1);
		expect(refreshes(r)).toHaveLength(1);
	});

	it('a refresh keeps the sign-in where it was: session only stays off the device', async () => {
		const r = githubRig();
		const account = await appSignIn(r, 'session');
		r.gh.clock.advance(8 * 3_600_000);
		await r.client.auth.token(account);
		expect((await r.client.auth.accounts()).map((a) => a.keep)).toEqual(['session']);
		const reload = createGitHubClient({ fetch: r.gh.fetch, app: null, indexedDB: r.idb });
		expect(await reload.store.get(account)).toBeNull();
	});

	it('a reused refresh token signs the account out: sign in again', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': 'x\n' } });
		const account = await appSignIn(r);
		const loc = r.loc(account);
		const c = await r.client.store.get(account);
		// Someone else spent the refresh token (a copy of the database on another machine).
		await r.gh.fetch(`${r.gh.relayOrigin}/github/login/oauth/access_token`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				client_id: r.gh.clientId,
				refresh_token: c?.refreshToken,
				grant_type: 'refresh_token',
			}),
		});
		r.gh.clock.advance(8 * 3_600_000);
		expect(await r.client.auth.token(account)).toBeNull();
		expect(await r.client.store.get(account)).toBeNull();
		expect(await r.client.provider.access(loc)).toBe('signed-out');
		await expect(r.client.provider.read(loc)).rejects.toMatchObject({ error: { kind: 'auth' } });
	});

	it('another tab that refreshed first: its token is used, nobody is signed out', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		const other = createGitHubClient({
			fetch: r.gh.fetch,
			app: { relayOrigin: r.gh.relayOrigin, clientId: r.gh.clientId },
			indexedDB: r.idb,
			now: () => r.gh.clock.now(),
			online: () => true,
		});
		r.gh.clock.advance(8 * 3_600_000);
		const hold = r.gh.hold({ endpoint: 'accessToken' });
		const mine = r.client.auth.token(account);
		await hold.arrived;
		const theirs = await other.auth.token(account);
		hold.release();
		expect(await mine).toBe(theirs);
		expect((await r.client.store.get(account))?.token).toBe(theirs);
	});

	it('offline: a token that still works is used; an expired one is offline', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		const c = await r.client.store.get(account);
		r.gh.setOffline(true);
		r.gh.clock.advance(8 * 3_600_000 - 60_000);
		expect(await r.client.auth.token(account)).toBe(c?.token);
		r.gh.clock.advance(120_000);
		await expect(r.client.auth.token(account)).rejects.toMatchObject({
			error: { kind: 'offline' },
		});
		// Being offline never signs anyone out.
		expect(await r.client.auth.usable(account)).toBe(true);
		expect(await r.client.provider.requestAccess(r.loc(account))).toBe('granted');
	});

	it('is not usable once the refresh token has expired too, or without a relay to refresh through', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		r.gh.clock.advance(15_811_200_000);
		expect(await r.client.auth.usable(account)).toBe(false);
		expect(await r.client.provider.access(r.loc(account))).toBe('signed-out');

		const r2 = githubRig();
		const a2 = await appSignIn(r2);
		const noRelay = createGitHubClient({
			fetch: r2.gh.fetch,
			app: null,
			indexedDB: r2.idb,
			now: () => r2.gh.clock.now(),
		});
		expect(await noRelay.auth.usable(a2)).toBe(true);
		r2.gh.clock.advance(8 * 3_600_000 - 60_000);
		const c = await noRelay.store.get(a2);
		expect(await noRelay.auth.token(a2)).toBe(c?.token);
		r2.gh.clock.advance(120_000);
		expect(await noRelay.auth.usable(a2)).toBe(false);
		expect(await noRelay.auth.token(a2)).toBeNull();
	});

	it('sign out deletes the record', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		await r.client.auth.signOut(account);
		expect(await r.client.store.get(account)).toBeNull();
		expect(await r.client.auth.accounts()).toEqual([]);
		expect(await r.client.auth.token(account)).toBeNull();
	});

	it('a caller that aborts does not cut the refresh off', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		r.gh.clock.advance(8 * 3_600_000);
		const hold = r.gh.hold({ endpoint: 'accessToken' });
		const c = new AbortController();
		const p = r.client.auth.token(account, c.signal);
		await hold.arrived;
		c.abort(new Error('gone'));
		await expect(p).rejects.toThrow('gone');
		hold.release();
		const t = await r.client.auth.token(account);
		expect(t).not.toBeNull();
		expect(refreshes(r)).toHaveLength(1);
	});
});
