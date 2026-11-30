// SPDX-License-Identifier: GPL-2.0-or-later
// "Use a token instead" (token-sign-in.ts; phase-4.md 7.3 A, 10.1, 18.2) on the fake GitHub: a
// token that can write is kept; one GitHub refuses, one with no repository, one that can only
// read, one without the repository asked about are refused and not kept, each with a problem
// strings-github.ts words; failures are failures; a session-only token stays off the device.
import { describe, expect, it } from 'vitest';
import { githubStrings } from '../../strings-github';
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
			},
			{
				owner: 'o',
				name: 'b',
				fullName: 'o/b',
				defaultBranch: 'main',
				private: true,
				canWrite: false,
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

	it('every problem has a sentence that names what to change', () => {
		expect(githubStrings.tokenProblem({ kind: 'invalid' })).toMatch(/did not accept/);
		expect(githubStrings.tokenProblem({ kind: 'no-repositories' })).toMatch(/Repository access/);
		expect(githubStrings.tokenProblem({ kind: 'read-only', repos: ['o/a'] })).toMatch(
			/o\/a.*Read and write/,
		);
		expect(
			githubStrings.tokenProblem({ kind: 'read-only', repos: ['a', 'b', 'c', 'd'] }),
		).toContain('a, b and 2 more');
		expect(githubStrings.tokenProblem({ kind: 'not-this-repository', repo: 'o/x' })).toContain(
			'o/x',
		);
	});
});
