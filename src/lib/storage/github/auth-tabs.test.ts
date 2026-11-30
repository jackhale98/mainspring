// SPDX-License-Identifier: GPL-2.0-or-later
// Two tabs refreshing one app sign-in at once (auth.ts; T8 review item 1): two clients on one
// fake-indexeddb and one set of Web Locks, the clock past the token's expiry. GitHub rotates the
// refresh token on every refresh, so a tab that refreshes with the old one gets
// `bad_refresh_token`; that must never delete the record the other tab just stored, nor sign the
// second tab out. Without Web Locks nothing is deleted on `bad_refresh_token`: the account needs a
// new sign-in until the stored refresh token changes. A refresh is never sent twice.
import { describe, expect, it } from 'vitest';
import type { CredentialStore } from '../store-types';
import { fakeLocks } from '../testing/fake-locks';
import { githubRig, type GitHubRig } from '../testing/github-rig';
import { REFRESH_LOCK } from './auth';
import type { Fetch } from '../net';

const EIGHT_HOURS = 8 * 3_600_000;

async function appSignIn(r: GitHubRig, keep: 'device' | 'session' = 'device'): Promise<string> {
	const flow = await r.client.auth.startDeviceFlow();
	r.gh.device.approve({ login: 'octo' });
	const out = await flow.wait({ keep });
	if (out.status !== 'signed-in') throw new Error(JSON.stringify(out));
	r.gh.clearRequests();
	return out.account.account;
}

const isRefresh = (i: RequestInfo | URL, init?: RequestInit): boolean =>
	String(i).endsWith('/github/login/oauth/access_token') &&
	(JSON.parse(String(init?.body ?? '{}')) as { grant_type?: string }).grant_type ===
		'refresh_token';

const refreshes = (r: GitHubRig) =>
	r.gh
		.requestsOf('accessToken')
		.filter((x) => (x.body as { grant_type: string }).grant_type === 'refresh_token');

/** A promise and its resolve. */
function gate(): { promise: Promise<void>; open: () => void } {
	let open!: () => void;
	const promise = new Promise<void>((r) => (open = r));
	return { promise, open };
}

/** Tab A: its refresh reaches GitHub (which rotates the token), then its answer waits for `held`. */
function tabA(locks: LockManager | null, lockTimeoutMs?: number) {
	const rotated = gate();
	const held = gate();
	const r = githubRig({
		locks,
		...(lockTimeoutMs === undefined ? {} : { lockTimeoutMs }),
		fetch:
			(f: Fetch): Fetch =>
			async (i, init) => {
				const res = await f(i, init);
				if (isRefresh(i, init)) {
					rotated.open();
					await held.promise;
				}
				return res;
			},
	});
	return { r, rotated, held };
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

describe('two tabs refreshing one sign-in (review item 1)', () => {
	it("A's new record lands between B's re-read and B's delete: nobody is signed out", async () => {
		const locks = fakeLocks();
		const a = tabA(locks);
		const account = await appSignIn(a.r);
		const aDone = gate();
		// Tab B: when it is about to delete the record, A's answer arrives and A stores it first.
		const b = githubRig({
			gh: a.r.gh,
			idb: a.r.idb,
			locks,
			store: (s: CredentialStore): CredentialStore => ({
				...s,
				remove: async (acc) => {
					a.held.open();
					await aDone.promise;
					return s.remove(acc);
				},
			}),
		});
		a.r.gh.clock.advance(EIGHT_HOURS);
		const before = await a.r.client.store.get(account);
		const pa = a.r.client.auth.token(account).then((t) => (aDone.open(), t));
		await a.rotated.promise;
		const pb = b.client.auth.token(account);
		await tick();
		a.held.open();
		const [ta, tb] = await Promise.all([pa, pb]);
		expect(ta).not.toBeNull();
		expect(ta).not.toBe(before?.token);
		expect(tb).toBe(ta);
		const after = await b.client.store.get(account);
		expect(after?.token).toBe(ta);
		expect(after?.refreshToken).not.toBe(before?.refreshToken);
		expect(refreshes(a.r)).toHaveLength(1);
		expect(await b.client.auth.usable(account)).toBe(true);
	});

	it("A's new record lands after B would have given up: B uses it", async () => {
		const locks = fakeLocks();
		const a = tabA(locks);
		const account = await appSignIn(a.r);
		const b = githubRig({ gh: a.r.gh, idb: a.r.idb, locks });
		a.r.gh.clock.advance(EIGHT_HOURS);
		const pa = a.r.client.auth.token(account);
		await a.rotated.promise;
		const pb = b.client.auth.token(account);
		await tick();
		a.held.open();
		const [ta, tb] = await Promise.all([pa, pb]);
		expect(ta).not.toBeNull();
		expect(tb).toBe(ta);
		expect((await b.client.store.get(account))?.token).toBe(ta);
		expect(refreshes(a.r)).toHaveLength(1);
	});

	it('without Web Locks nothing is deleted: the losing tab needs the stored token, then has it', async () => {
		const a = tabA(null);
		const account = await appSignIn(a.r);
		const b = githubRig({ gh: a.r.gh, idb: a.r.idb, locks: null });
		a.r.gh.clock.advance(EIGHT_HOURS);
		const pa = a.r.client.auth.token(account);
		await a.rotated.promise;
		const tb = await b.client.auth.token(account); // bad_refresh_token: A has not stored yet
		a.held.open();
		const ta = await pa;
		expect(ta).not.toBeNull();
		expect(tb).toBeNull();
		// The record is A's, kept; B's next call takes it.
		expect((await b.client.store.get(account))?.token).toBe(ta);
		expect(await b.client.auth.token(account)).toBe(ta);
		expect(await b.client.auth.usable(account)).toBe(true);
	});

	it('without Web Locks a spent refresh token keeps the record but asks for a new sign-in', async () => {
		const r = githubRig({ locks: null });
		const account = await appSignIn(r);
		const c = await r.client.store.get(account);
		await r.gh.fetch(`${r.gh.relayOrigin}/github/login/oauth/access_token`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				client_id: r.gh.clientId,
				refresh_token: c?.refreshToken,
				grant_type: 'refresh_token',
			}),
		});
		r.gh.clock.advance(EIGHT_HOURS);
		expect(await r.client.auth.token(account)).toBeNull();
		expect(await r.client.store.get(account)).not.toBeNull();
		expect(await r.client.auth.usable(account)).toBe(false);
		expect(await r.client.provider.access(r.loc(account))).toBe('signed-out');
	});

	it('a refresh is sent once: never tried again after a failure (GitHub may have rotated it)', async () => {
		const r = githubRig();
		const account = await appSignIn(r);
		r.gh.failNext({ endpoint: 'accessToken', status: 502 });
		r.gh.clock.advance(EIGHT_HOURS);
		await expect(r.client.auth.token(account)).rejects.toMatchObject({ error: { kind: 'server' } });
		expect(r.gh.requestsOf('accessToken')).toHaveLength(1);
		// The record is untouched; the next call refreshes.
		expect(await r.client.auth.token(account)).not.toBeNull();
	});
});

describe('signing out while a refresh is on its way (re-check item A)', () => {
	it('another tab signs out: the refresh that answers later does not bring the account back', async () => {
		const locks = fakeLocks();
		const a = tabA(locks);
		const account = await appSignIn(a.r);
		const b = githubRig({ gh: a.r.gh, idb: a.r.idb, locks });
		a.r.gh.clock.advance(EIGHT_HOURS);
		const pa = a.r.client.auth.token(account);
		await a.rotated.promise;
		const out = b.client.auth.signOut(account);
		await tick();
		a.held.open();
		await Promise.all([pa, out]);
		expect(await b.client.auth.accounts()).toEqual([]);
		expect(await a.r.client.auth.accounts()).toEqual([]);
		expect(await a.r.client.store.get(account)).toBeNull();
	});

	it('the same tab signs out of a session-only sign-in: nothing reaches the device', async () => {
		for (const locks of [fakeLocks(), null]) {
			const a = tabA(locks);
			const account = await appSignIn(a.r, 'session');
			a.r.gh.clock.advance(EIGHT_HOURS);
			const pa = a.r.client.auth.token(account);
			await a.rotated.promise;
			const out = a.r.client.auth.signOut(account);
			await tick();
			a.held.open();
			await Promise.all([pa.catch(() => null), out]);
			expect(await a.r.client.auth.accounts(), String(locks)).toEqual([]);
			// What a reload finds in IndexedDB: nothing.
			const reload = githubRig({ gh: a.r.gh, idb: a.r.idb, locks: null });
			expect(await reload.client.store.get(account), String(locks)).toBeNull();
			expect(await reload.client.auth.accounts(), String(locks)).toEqual([]);
		}
	});

	it('a refresh keeps the sign-in where it was read: never moved to the device', async () => {
		const locks = fakeLocks();
		const a = tabA(locks);
		const account = await appSignIn(a.r, 'session');
		a.r.gh.clock.advance(EIGHT_HOURS);
		const pa = a.r.client.auth.token(account);
		await a.rotated.promise;
		a.held.open();
		expect(await pa).not.toBeNull();
		expect((await a.r.client.auth.accounts()).map((x) => x.keep)).toEqual(['session']);
		const reload = githubRig({ gh: a.r.gh, idb: a.r.idb, locks: null });
		expect(await reload.client.store.get(account)).toBeNull();
	});
});

describe('a tab frozen while it holds the refresh lock (re-check item D)', () => {
	it('the others wait a bounded time, then fail as offline, or take a token stored meanwhile', async () => {
		const locks = fakeLocks();
		const r = githubRig({ locks, lockTimeoutMs: 50 });
		const account = await appSignIn(r);
		r.gh.clock.advance(EIGHT_HOURS);
		// Another tab took the lock and froze (a suspended phone tab).
		void locks.request(`${REFRESH_LOCK}${account}`, () => new Promise(() => undefined));
		await expect(r.client.auth.token(account)).rejects.toMatchObject({
			error: { kind: 'offline', detail: 'github: refresh lock timed out' },
		});
		expect(r.gh.requestsOf('accessToken')).toHaveLength(0);
		// A record another tab stored meanwhile is taken.
		const c = await r.client.store.get(account);
		if (!c) throw new Error('no credential');
		const pending = r.client.auth.token(account);
		await r.client.store.put(
			{ ...c, token: 'stored-by-another-tab', expiresAt: r.gh.clock.now() + EIGHT_HOURS },
			'device',
		);
		expect(await pending).toBe('stored-by-another-tab');
		// Signing out does not hang either.
		await r.client.auth.signOut(account);
		expect(await r.client.store.get(account)).toBeNull();
	});
});
