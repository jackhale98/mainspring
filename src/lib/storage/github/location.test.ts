// SPDX-License-Identifier: GPL-2.0-or-later
// What a GitHub location may be made of (location.ts; phase-4.md 10.1; T15): the repository, the
// branch and the folder are checked before they reach the provider, whatever the view that made them.
import { describe, expect, it } from 'vitest';
import type { GitHubLocation } from '../types';
import { folderOf, isBranchName, locationProblem, normalFolder } from './location';

const loc = (o: Partial<GitHubLocation> = {}): GitHubLocation => ({
	kind: 'github',
	account: '101',
	owner: 'octo',
	repo: 'plans',
	branch: 'main',
	dir: 'plans/demo',
	...o,
});

describe('locationProblem', () => {
	it('accepts an ordinary location and the repository root', () => {
		expect(locationProblem(loc())).toBeNull();
		expect(locationProblem(loc({ dir: '' }))).toBeNull();
		expect(
			locationProblem(loc({ owner: 'octo-org_1', repo: 'my.plans-2', branch: 'feature/x-1' })),
		).toBeNull();
	});

	it('names the part that is wrong', () => {
		expect(locationProblem(loc({ owner: '' }))).toBe('owner');
		expect(locationProblem(loc({ owner: 'a/b' }))).toBe('owner');
		expect(locationProblem(loc({ repo: '..' }))).toBe('repo');
		expect(locationProblem(loc({ repo: 'a b' }))).toBe('repo');
		expect(locationProblem(loc({ repo: 'x?y=1' }))).toBe('repo');
		expect(locationProblem(loc({ branch: 'a..b' }))).toBe('branch');
		expect(locationProblem(loc({ account: '' }))).toBe('account');
		expect(locationProblem(loc({ account: 'a b' }))).toBe('account');
	});

	it('refuses folders that are not plain workspace paths', () => {
		for (const dir of ['/x', 'x/', 'a//b', 'a/./b', 'a/../b', 'a\\b', '.git', 'a/.GIT/b', ' x']) {
			expect(locationProblem(loc({ dir })), dir).toBe('dir');
		}
	});
});

describe('isBranchName', () => {
	it('follows git check-ref-format', () => {
		for (const ok of ['main', 'release/1.0', 'fix_it', 'a.b', 'ünï'])
			expect(isBranchName(ok), ok).toBe(true);
		for (const bad of [
			'',
			'@',
			'-x',
			'a b',
			'a~1',
			'a^',
			'a:b',
			'a?',
			'a*',
			'a[',
			'a\\b',
			'a..b',
			'a@{b',
			'a//b',
			'/a',
			'a/',
			'a.',
			'a.lock',
			'a/.b',
			'a/b.lock/c',
			'a\u0007',
			'x'.repeat(256),
		]) {
			expect(isBranchName(bad), JSON.stringify(bad)).toBe(false);
		}
	});
});

describe('folderOf', () => {
	it('trims what is around a typed folder, and reads an empty one as the root', () => {
		expect(normalFolder('  /plans/demo/ ')).toBe('plans/demo');
		expect(folderOf('')).toEqual({ ok: true, dir: '' });
		expect(folderOf(' / ')).toEqual({ ok: true, dir: '' });
		expect(folderOf('plans/demo')).toEqual({ ok: true, dir: 'plans/demo' });
	});

	it('says why a folder cannot be used', () => {
		expect(folderOf('a//b')).toEqual({ ok: false, problem: 'segments' });
		expect(folderOf('a\\b')).toEqual({ ok: false, problem: 'segments' });
		expect(folderOf('a/../b')).toEqual({ ok: false, problem: 'dot' });
		expect(folderOf('./a')).toEqual({ ok: false, problem: 'dot' });
		expect(folderOf('a/.git')).toEqual({ ok: false, problem: 'git' });
		expect(folderOf('a\u0000b')).toEqual({ ok: false, problem: 'characters' });
		expect(folderOf('a/'.repeat(600))).toEqual({ ok: false, problem: 'long' });
	});
});
