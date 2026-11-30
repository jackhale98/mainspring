// SPDX-License-Identifier: GPL-2.0-or-later
// "Use a token instead" (token-sign-in.ts; phase-4.md 7.3 A, 10.1, 18.2) on the fake GitHub: a
// token that can write is kept; one GitHub refuses, one with no repository, one that can only
// read, one without the repository asked about are refused and not kept, each with a problem
// strings-github.ts words (strings-github.test.ts); failures are failures; a session-only token
// stays off the device.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../net';
import { githubRig, TOKEN } from '../testing/github-rig';
import { blockingProblem, tokenExpiry } from './token-sign-in';

function seeded() {
	const r = githubRig();
	r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': 'x\n' } });
	r.gh.seedRepo({ owner: 'octo', name: 'notes', files: { 'n.tjp': 'x\n' } });
	return r;
}

describe('signing in with a token', () => {
	it('keeps a token that can write, with the account and the repositories it reaches', async () => {
		const r = seeded();
		r.gh.addToken(TOKEN, { login: 'octo', repos: ['octo/plans'] });
		const s = await r.client.auth.signInWithToken(` ${TOKEN}\n`, { keep: 'device' });
		expect(s).toMatchObject({
			status: 'signed-in',
			account: { login: 'octo', kind: 'token', keep: 'device', expiresAt: null },
			problems: [],
		});
		if (s.status !== 'signed-in') return;
		expect(s.repos.map((x) => [x.fullName, x.canWrite])).toEqual([['octo/plans', true]]);
		const c = await r.client.store.get(s.account.account);
		expect(c).toMatchObject({ token: TOKEN, kind: 'token', refreshToken: null, login: 'octo' });
		expect(c?.account).toBe(String(r.gh.userId('octo')));
		expect(JSON.stringify(await r.client.auth.accounts())).not.toContain(TOKEN);
	});

	it('keeps no made-up permissions for a token (review item 2)', async () => {
		const r = seeded();
		r.gh.addToken(TOKEN, { login: 'octo' });
		const s = await r.client.auth.signInWithToken(TOKEN, { keep: 'device' });
		if (s.status !== 'signed-in') throw new Error(JSON.stringify(s));
		expect((await r.client.store.get(s.account.account))?.permissions).toBeNull();
	});

	it('decides write access by a probe, not by permissions.push (review item 2)', async () => {
		// On GitHub `permissions.push` in /user/repos is the user's role; a fine-grained token with
		// "Contents: Read-only" still lists push: true. The fake is made to answer that way here.
		const pushTrue =
			(f: Fetch): Fetch =>
			async (i, init) => {
				const res = await f(i, init);
				if (!new URL(String(i)).pathname.startsWith('/user/repos')) return res;
				const repos = (await res.json()) as { permissions: { push: boolean } }[];
				for (const x of repos) x.permissions.push = true;
				return new Response(JSON.stringify(repos), { status: res.status, headers: res.headers });
			};
		const r = githubRig({ fetch: pushTrue });
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': 'x\n' } });
		r.gh.seedRepo({ owner: 'octo', name: 'notes', files: { 'n.tjp': 'x\n' } });
		r.gh.addToken(TOKEN, { login: 'octo', contents: 'read' });
		expect(
			await r.client.auth.signInWithToken(TOKEN, { keep: 'device', repo: 'octo/notes' }),
		).toEqual({ status: 'refused', problems: [{ kind: 'read-only', repos: ['octo/notes'] }] });
		expect(await r.client.auth.accounts()).toEqual([]);
		// Without a repository asked about, a 403 may be an organisation's SAML rule rather than
		// the token's permission (re-check C): the hint decides, and a write later says so.
		expect((await r.client.auth.signInWithToken(TOKEN, { keep: 'device' })).status).toBe(
			'signed-in',
		);
		// The probe is an empty blob: nothing reachable is made, no branch moves.
		const probes = r.gh.requestsOf('createBlob');
		expect(probes.map((p) => [p.body, p.status])).toEqual([
			[{ content: '', encoding: 'base64' }, 403],
			[{ content: '', encoding: 'base64' }, 403],
		]);
		expect(r.gh.requestsOf('createTree')).toHaveLength(0);
		r.gh.addToken(TOKEN, { login: 'octo', contents: 'write' });
		expect((await r.client.auth.signInWithToken(TOKEN, { keep: 'device' })).status).toBe(
			'signed-in',
		);
	});

	it('works when the browser hides headers GitHub does not expose (review item 6)', async () => {
		// What a page sees of a cross-origin response: the CORS-safelisted headers and the exposed
		// ones. GitHub sends these two, but likely does not expose them.
		const SAFE = ['cache-control', 'content-language', 'content-length', 'content-type', 'expires'];
		const cors =
			(f: Fetch): Fetch =>
			async (i, init) => {
				const res = await f(i, init);
				const all = new Headers(res.headers);
				all.set('github-authentication-token-expiration', '2027-01-01 00:00:00 UTC');
				if (res.status === 403) all.set('x-accepted-github-permissions', 'contents=write');
				const exposed = (all.get('access-control-expose-headers') ?? '')
					.split(',')
					.map((x) => x.trim().toLowerCase());
				const seen = new Headers();
				all.forEach((v, k) => {
					if (SAFE.includes(k) || exposed.includes(k)) seen.set(k, v);
				});
				return new Response(res.body, { status: res.status, headers: seen });
			};
		const r = githubRig({ fetch: cors });
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': 'x\n' } });
		r.gh.addToken(TOKEN, { login: 'octo' });
		const s = await r.client.auth.signInWithToken(TOKEN, { keep: 'device' });
		expect(s).toMatchObject({ status: 'signed-in', account: { expiresAt: null } });
		if (s.status !== 'signed-in') return;
		r.gh.addToken(TOKEN, { login: 'octo', contents: 'read' });
		const w = await r.client.provider.write(r.loc(s.account.account), {
			base: r.gh.head('octo/plans') ?? '',
			files: new Map([['a.tjp', new TextEncoder().encode('y\n')]]),
			message: 'm',
		});
		expect(w).toEqual({
			status: 'failed',
			error: { kind: 'permission', retryAfterMs: null, detail: 'github: createBlob 403' },
		});
	});

	it('a probe GitHub refuses as unprocessable (422) leaves the hint to decide (re-check B)', async () => {
		const r = seeded();
		r.gh.addToken(TOKEN, { login: 'octo' });
		r.gh.failNext({ endpoint: 'createBlob', status: 422 });
		expect((await r.client.auth.signInWithToken(TOKEN, { keep: 'device' })).status).toBe(
			'signed-in',
		);
		expect(r.gh.requestsOf('createBlob').map((p) => p.status)).toEqual([422]);
	});

	it('probes a repository that is not archived, and takes a 403 elsewhere than asked as unknown (re-check C)', async () => {
		const archiveFirst =
			(f: Fetch): Fetch =>
			async (i, init) => {
				const res = await f(i, init);
				if (!new URL(String(i)).pathname.startsWith('/user/repos')) return res;
				const repos = (await res.json()) as { name: string; archived: boolean }[];
				for (const x of repos) x.archived = x.name === 'attic';
				return new Response(JSON.stringify(repos), { status: res.status, headers: res.headers });
			};
		const r = githubRig({ fetch: archiveFirst });
		r.gh.seedRepo({ owner: 'octo', name: 'attic', files: { 'a.tjp': 'x\n' } });
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'p.tjp': 'x\n' } });
		r.gh.addToken(TOKEN, { login: 'octo' });
		const s = await r.client.auth.signInWithToken(TOKEN, { keep: 'device' });
		expect(s.status).toBe('signed-in');
		expect(r.gh.requestsOf('createBlob').map((p) => p.params['repo'])).toEqual(['plans']);
		if (s.status === 'signed-in') {
			expect(s.repos.map((x) => [x.fullName, x.archived])).toEqual([
				['octo/attic', true],
				['octo/plans', false],
			]);
		}
		// An organisation enforcing SAML answers 403 to a token not yet authorised for it.
		const saml = { message: 'Resource protected by organization SAML enforcement.' };
		r.gh.failNext({ endpoint: 'createBlob', status: 403, body: saml });
		expect((await r.client.auth.signInWithToken(TOKEN, { keep: 'device' })).status).toBe(
			'signed-in',
		);
		r.gh.failNext({ endpoint: 'createBlob', status: 403, body: saml });
		expect(
			await r.client.auth.signInWithToken(TOKEN, { keep: 'device', repo: 'octo/plans' }),
		).toEqual({ status: 'refused', problems: [{ kind: 'read-only', repos: ['octo/plans'] }] });
	});

	it('an empty repository cannot be probed: the hint decides', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'fresh', empty: true });
		r.gh.addToken(TOKEN, { login: 'octo' });
		expect((await r.client.auth.signInWithToken(TOKEN, { keep: 'device' })).status).toBe(
			'signed-in',
		);
		expect(r.gh.requestsOf('createBlob').map((p) => p.status)).toEqual([409]);
	});

	it('refuses a token GitHub does not take, and keeps nothing', async () => {
		const r = seeded();
		for (const t of ['not-known', '', 'two words']) {
			expect(await r.client.auth.signInWithToken(t, { keep: 'device' })).toEqual({
				status: 'refused',
				problems: [{ kind: 'invalid' }],
			});
		}
		expect(await r.client.auth.accounts()).toEqual([]);
	});

	it('refuses a token with no repository, or that can only read', async () => {
		const r = seeded();
		r.gh.addToken('none', { login: 'octo', repos: [] });
		r.gh.addToken('reader', { login: 'octo', contents: 'read' });
		expect(await r.client.auth.signInWithToken('none', { keep: 'device' })).toEqual({
			status: 'refused',
			problems: [{ kind: 'no-repositories' }],
		});
		expect(await r.client.auth.signInWithToken('reader', { keep: 'device' })).toEqual({
			status: 'refused',
			problems: [{ kind: 'read-only', repos: ['octo/notes', 'octo/plans'] }],
		});
		expect(await r.client.auth.accounts()).toEqual([]);
	});

	it('checks the repository asked about', async () => {
		const r = seeded();
		r.gh.addToken(TOKEN, { login: 'octo', repos: ['octo/notes'] });
		expect(
			await r.client.auth.signInWithToken(TOKEN, { keep: 'device', repo: 'Octo/Plans' }),
		).toEqual({
			status: 'refused',
			problems: [{ kind: 'not-this-repository', repo: 'Octo/Plans' }],
		});
		const ok = await r.client.auth.signInWithToken(TOKEN, { keep: 'device', repo: 'octo/NOTES' });
		expect(ok.status).toBe('signed-in');
	});

	it('names the repositories it can only read without refusing it', () => {
		const repos = [
			{
				owner: 'o',
				name: 'a',
				fullName: 'o/a',
				defaultBranch: 'main',
				private: true,
				canWrite: true,
				archived: false,
			},
			{
				owner: 'o',
				name: 'b',
				fullName: 'o/b',
				defaultBranch: 'main',
				private: true,
				canWrite: false,
				archived: false,
			},
		];
		expect(blockingProblem(repos, undefined)).toBeNull();
		expect(blockingProblem(repos, 'o/b')).toEqual({ kind: 'read-only', repos: ['o/b'] });
		expect(blockingProblem([], undefined)).toEqual({ kind: 'no-repositories' });
	});

	it('is a failure, not a refusal, when GitHub cannot be reached', async () => {
		const r = seeded();
		r.gh.addToken(TOKEN, { login: 'octo' });
		r.gh.setOffline(true);
		expect(await r.client.auth.signInWithToken(TOKEN, { keep: 'device' })).toMatchObject({
			status: 'failed',
			error: { kind: 'offline' },
		});
		r.gh.setOffline(false);
		r.gh.failNext({ endpoint: 'userRepos', status: 500, times: 9 });
		expect(await r.client.auth.signInWithToken(TOKEN, { keep: 'device' })).toMatchObject({
			status: 'failed',
			error: { kind: 'server' },
		});
		expect(await r.client.auth.accounts()).toEqual([]);
	});

	it('keeps a session-only token off the device', async () => {
		const r = seeded();
		await r.signIn(TOKEN, { keep: 'session' });
		expect((await r.client.auth.accounts()).map((a) => a.keep)).toEqual(['session']);
	});

	it('reads the token’s expiry from GitHub’s header', () => {
		const h = (v: string) => new Headers({ 'github-authentication-token-expiration': v });
		expect(tokenExpiry(h('2026-12-01 00:00:00 UTC'))).toBe(Date.UTC(2026, 11, 1));
		expect(tokenExpiry(h('2026-12-01 00:00:00 -0800'))).toBe(Date.UTC(2026, 11, 1, 8));
		expect(tokenExpiry(h('soon'))).toBeNull();
		expect(tokenExpiry(new Headers())).toBeNull();
	});
});
