// SPDX-License-Identifier: GPL-2.0-or-later
// Signing out deletes an account's kept issues (forget.ts, storage/github/auth.ts; phase-5.md 7), makes
// no database where there is none, and succeeds when the deletion cannot.
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { githubRig } from '../storage/testing/github-rig';
import { createIssueStore } from './cache';
import { FORGET_MS, forgetIssues, ISSUES_DB } from './forget';
import type { KeptIssues } from './types';

const KEPT: KeptIssues = { issues: [], people: [], me: null, repo: null, at: 1 };
const names = async (f: IDBFactory) => (await f.databases()).map((d) => d.name);

afterEach(() => vi.useRealTimers());

describe('forgetIssues', () => {
	it('makes no database where there is none', async () => {
		const f = new IDBFactory();
		await forgetIssues(f, '1');
		expect(await names(f)).toEqual([]);
		// One made afterwards is whole.
		const store = createIssueStore({ indexedDB: f });
		await store.write('1', 'octo/plans', KEPT);
		expect(await store.read('1', 'octo/plans')).toEqual(KEPT);
	});

	it('leaves a database it does not know as it is', async () => {
		const f = new IDBFactory();
		await new Promise<void>((resolve) => {
			const r = f.open(ISSUES_DB, 4);
			r.onsuccess = () => {
				r.result.close();
				resolve();
			};
		});
		await expect(forgetIssues(f, '1')).resolves.toBeUndefined();
	});

	it('does not wait for a browser that never opens the database', async () => {
		vi.useFakeTimers();
		const f = { open: () => ({}) } as unknown as IDBFactory;
		let over = false;
		const p = forgetIssues(f, '1').then(() => (over = true));
		await vi.advanceTimersByTimeAsync(FORGET_MS - 1);
		expect(over).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		await p;
		expect(over).toBe(true);
	});
});

describe('signing out', () => {
	it('deletes that account’s issues, and no one else’s', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans' });
		const account = await r.signIn();
		const store = createIssueStore({ indexedDB: r.idb });
		await store.write(account, 'octo/plans', KEPT);
		await store.write('other', 'octo/plans', KEPT);
		await r.client.auth.signOut(account);
		expect(await store.read(account, 'octo/plans')).toBeNull();
		expect(await store.read('other', 'octo/plans')).toEqual(KEPT);
	});

	it('makes no database for someone who never opened Issues', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans' });
		await r.client.auth.signOut(await r.signIn());
		expect(await names(r.idb)).not.toContain(ISSUES_DB);
	});

	it('signs out also when the issues cannot be deleted', async () => {
		const idb = new IDBFactory();
		const open = idb.open.bind(idb);
		idb.open = (name: string, version?: number) => {
			if (name === ISSUES_DB) throw new DOMException('no', 'SecurityError');
			return open(name, version);
		};
		const r = githubRig({ idb });
		r.gh.seedRepo({ owner: 'octo', name: 'plans' });
		const account = await r.signIn();
		await r.client.auth.signOut(account);
		expect(await r.client.auth.accounts()).toEqual([]);
	});

	it('goes with a sign-in that GitHub ended: that account is in no list to sign out of', async () => {
		const r = githubRig();
		const flow = await r.client.auth.startDeviceFlow();
		r.gh.device.approve({ login: 'octo' });
		const out = await flow.wait({ keep: 'device' });
		if (out.status !== 'signed-in') throw new Error(out.status);
		const { account } = out.account;
		const store = createIssueStore({ indexedDB: r.idb });
		await store.write(account, 'octo/plans', KEPT);
		// The refresh token is spent elsewhere (another device), so the next refresh is refused.
		const c = await r.client.store.get(account);
		await r.gh.fetch(`${r.gh.relayOrigin}/github/login/oauth/access_token`, {
			method: 'POST',
			body: JSON.stringify({
				client_id: r.gh.clientId,
				refresh_token: c?.refreshToken,
				grant_type: 'refresh_token',
			}),
		});
		r.gh.clock.advance(9 * 3_600_000);
		expect(await r.client.auth.token(account)).toBeNull();
		expect(await store.read(account, 'octo/plans')).toBeNull();
	});
});
