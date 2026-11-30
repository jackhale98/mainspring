// SPDX-License-Identifier: GPL-2.0-or-later
// What a token cannot do, in words (strings-github.ts): every problem has a sentence, and the
// sentence names the repositories and the setting to change. Not the wording itself.
import { describe, expect, it } from 'vitest';
import type { TokenProblem } from './storage/github/auth';
import { githubStrings } from './strings-github';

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
