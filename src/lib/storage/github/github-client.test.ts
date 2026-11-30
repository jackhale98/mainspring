// SPDX-License-Identifier: GPL-2.0-or-later
// The client that puts the GitHub provider together (github-client.ts): the build's configuration
// by default (none, so no device flow), one network allowlist for everything, and the pieces
// sharing one credential store.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { FakeGitHub } from '../../../../tests/fakes/github';
import { createGitHubClient } from './github-client';

describe('createGitHubClient', () => {
	it('takes the build’s configuration: none, so the device flow is off', async () => {
		const gh = new FakeGitHub();
		const client = createGitHubClient({ fetch: gh.fetch, indexedDB: new IDBFactory() });
		expect(client.app).toBeNull();
		expect(client.auth.deviceFlow).toBe(false);
		await expect(client.auth.startDeviceFlow()).rejects.toMatchObject({
			error: { kind: 'unsupported' },
		});
		expect(gh.requests).toHaveLength(0);
	});

	it('signs in, lists, reads and writes through one store and one allowlist', async () => {
		const gh = new FakeGitHub();
		gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'plan.tjp': 'one\n' } });
		gh.addToken('SECRET-client', { login: 'octo' });
		const client = createGitHubClient({
			fetch: gh.fetch,
			indexedDB: new IDBFactory(),
			app: { relayOrigin: gh.relayOrigin, clientId: gh.clientId },
			online: () => true,
		});
		const s = await client.auth.signInWithToken('SECRET-client', { keep: 'session' });
		if (s.status !== 'signed-in') throw new Error(JSON.stringify(s));
		const account = s.account.account;
		expect((await client.listing.repos(account)).map((r) => r.fullName)).toEqual(['octo/plans']);
		const loc = {
			kind: 'github',
			account,
			owner: 'octo',
			repo: 'plans',
			branch: 'main',
			dir: '',
		} as const;
		const snap = await client.provider.read(loc);
		const w = await client.provider.write(loc, {
			base: snap.revision,
			files: new Map([['plan.tjp', new TextEncoder().encode('two\n')]]),
			message: 'Two',
		});
		expect(w.status).toBe('written');
		expect(gh.text('octo/plans', 'plan.tjp')).toBe('two\n');
		expect(new Set(gh.requests.map((r) => new URL(r.url).origin))).toEqual(
			new Set(['https://api.github.com']),
		);
		await client.auth.signOut(account);
		expect(await client.provider.access(loc)).toBe('signed-out');
	});
});
