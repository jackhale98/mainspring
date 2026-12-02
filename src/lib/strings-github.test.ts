// SPDX-License-Identifier: GPL-2.0-or-later
// What a token cannot do, in words (strings-github.ts): every problem has a sentence, and the
// sentence names the repositories and the setting to change. Not the wording itself.
import { describe, expect, it } from 'vitest';
import { GITHUB_APP_SETTINGS_URL, type TokenProblem } from './storage/github/auth';
import { GITHUB_APP_SETTINGS, githubStrings } from './strings-github';

describe('githubStrings.tokenProblem', () => {
	it('words every problem, naming what to change', () => {
		const cases: [TokenProblem, RegExp][] = [
			[{ kind: 'invalid' }, /token/],
			[{ kind: 'no-repositories' }, /Repository access/],
			[{ kind: 'read-only', repos: ['o/a'] }, /o\/a.*Contents.*Read and write/],
			[{ kind: 'not-this-repository', repo: 'o/x' }, /o\/x.*Repository access/],
		];
		for (const [p, re] of cases) expect(githubStrings.tokenProblem(p)).toMatch(re);
	});

	it('names a few repositories and counts the rest', () => {
		const say = (repos: string[]) => githubStrings.tokenProblem({ kind: 'read-only', repos });
		expect(say(['a', 'b'])).toContain('a and b');
		expect(say(['a', 'b', 'c'])).toContain('a, b and c');
		expect(say(['a', 'b', 'c', 'd', 'e'])).toContain('a, b and 3 more');
	});
});

describe('githubStrings.failure (T15)', () => {
	const kinds = [
		'offline',
		'auth',
		'rate-limited',
		'permission',
		'not-found',
		'quota',
		'too-large',
		'unsupported',
		'server',
	] as const;

	it('words every kind, without its detail', () => {
		const said = kinds.map((kind) =>
			githubStrings.failure({ kind, retryAfterMs: null, detail: 'SECRET-detail-xyz' }),
		);
		for (const s of said) {
			expect(s.length).toBeGreaterThan(10);
			expect(s).not.toContain('SECRET-detail-xyz');
		}
		expect(new Set(said).size).toBe(said.length);
	});

	it('says how long to wait when GitHub limits requests', () => {
		const say = (ms: number | null) =>
			githubStrings.failure({ kind: 'rate-limited', retryAfterMs: ms, detail: '' });
		expect(say(null)).toContain('a minute');
		expect(say(30_000)).toContain('a minute');
		expect(say(5 * 60_000)).toContain('about 5 minutes');
		expect(say(3 * 3_600_000)).toContain('a couple of hours');
	});

	it('Reconnect names the account that must sign in, when it is known (N3)', () => {
		const R = githubStrings.signIn.reconnect;
		expect(R['signed-out']('o/r', 'octo')).toContain('Sign in as octo');
		expect(R['signed-out']('o/r', null)).toContain('Sign in again');
		expect(R.denied('o/r', 'octo')).toContain('octo');
		expect(R.denied('o/r', null)).toContain('o/r');
	});

	it('the token hint follows the choice of staying signed in (N2)', () => {
		expect(githubStrings.signIn.token.hint).toContain('this device');
		expect(githubStrings.signIn.token.hintSession).toContain('this session only');
		expect(githubStrings.signIn.token.hintSession).not.toContain('this device');
	});

	it('names the same settings page as the provider', () => {
		expect(GITHUB_APP_SETTINGS).toBe(GITHUB_APP_SETTINGS_URL);
	});
});
