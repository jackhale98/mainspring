// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
	assertWorkspacePath,
	basename,
	dirname,
	hasIncludeSuffix,
	includeName,
	isProjectFile,
	isWorkspacePath,
	newFileProblem,
	pathLookup,
	resolveIncludePath,
} from './paths';

describe('workspace paths', () => {
	it('accepts relative POSIX paths only', () => {
		for (const p of ['plan.tjp', 'lib/a.tji', 'a/b/c.tji', 'é/ü.tji'])
			expect(isWorkspacePath(p)).toBe(true);
		for (const p of [
			'',
			'/plan.tjp',
			'a//b.tji',
			'./a.tji',
			'a/../b.tji',
			'a\\b.tji',
			'a/',
			'..',
		]) {
			expect(isWorkspacePath(p)).toBe(false);
		}
		expect(() => assertWorkspacePath('../x.tji')).toThrow(/invalid workspace path/);
	});

	it('splits directory and name', () => {
		expect(dirname('plan.tjp')).toBe('');
		expect(dirname('a/b/c.tji')).toBe('a/b');
		expect(basename('a/b/c.tji')).toBe('c.tji');
		expect(hasIncludeSuffix('x.tji')).toBe(true);
		expect(hasIncludeSuffix('x.TJI')).toBe(false);
		expect(isProjectFile('x.tjp')).toBe(true);
	});
});

describe('resolveIncludePath (Scanner#include)', () => {
	const lookup = pathLookup([
		'plan.tjp',
		'parts/tasks.tji',
		'parts/shared.tji',
		'parts/deep/more.tji',
		'top.tji',
	]);

	it('resolves relative to the including file', () => {
		expect(resolveIncludePath('plan.tjp', 'parts/tasks.tji', lookup)).toEqual({
			ok: true,
			path: 'parts/tasks.tji',
		});
		expect(resolveIncludePath('parts/tasks.tji', 'deep/more.tji', lookup)).toEqual({
			ok: true,
			path: 'parts/deep/more.tji',
		});
		expect(resolveIncludePath('parts/deep/more.tji', '../shared.tji', lookup)).toEqual({
			ok: true,
			path: 'parts/shared.tji',
		});
		expect(resolveIncludePath('parts/deep/more.tji', '../../top.tji', lookup)).toEqual({
			ok: true,
			path: 'top.tji',
		});
		expect(resolveIncludePath('plan.tjp', './parts//tasks.tji', lookup)).toEqual({
			ok: true,
			path: 'parts/tasks.tji',
		});
	});

	it('requires the .tji suffix before anything else', () => {
		expect(resolveIncludePath('plan.tjp', '/abs/x.tjp', lookup)).toEqual({
			ok: false,
			problem: 'bad-suffix',
		});
		expect(resolveIncludePath('plan.tjp', 'parts/tasks.TJI', lookup)).toEqual({
			ok: false,
			problem: 'bad-suffix',
		});
	});

	it('does not resolve absolute paths or paths above the root', () => {
		expect(resolveIncludePath('plan.tjp', '/parts/tasks.tji', lookup)).toEqual({
			ok: false,
			problem: 'outside-workspace',
		});
		expect(resolveIncludePath('plan.tjp', '../plan.tji', lookup)).toEqual({
			ok: false,
			problem: 'outside-workspace',
		});
		expect(resolveIncludePath('parts/tasks.tji', '../../x.tji', lookup)).toEqual({
			ok: false,
			problem: 'outside-workspace',
		});
	});

	it('reports missing files, and ".." after a missing directory, as not found', () => {
		expect(resolveIncludePath('plan.tjp', 'nope.tji', lookup)).toEqual({
			ok: false,
			problem: 'not-found',
		});
		expect(resolveIncludePath('plan.tjp', 'nodir/../top.tji', lookup)).toEqual({
			ok: false,
			problem: 'not-found',
		});
		expect(resolveIncludePath('plan.tjp', 'parts/../top.tji', lookup)).toEqual({
			ok: true,
			path: 'top.tji',
		});
		expect(resolveIncludePath('plan.tjp', 'parts', lookup)).toEqual({
			ok: false,
			problem: 'bad-suffix',
		});
		expect(resolveIncludePath('plan.tjp', 'a\\b.tji', lookup)).toEqual({
			ok: false,
			problem: 'not-found',
		});
	});
});

describe('includeName', () => {
	const files = ['plans/main.tjp', 'plans/parts/build.tji', 'shared/people.tji', 'top.tji'];
	const lookup = pathLookup(files);
	it('writes the path relative to the including file, and it resolves back', () => {
		const cases: Array<[string, string, string]> = [
			['plans/main.tjp', 'plans/parts/build.tji', 'parts/build.tji'],
			['plans/main.tjp', 'shared/people.tji', '../shared/people.tji'],
			['plans/main.tjp', 'top.tji', '../top.tji'],
			['plans/parts/build.tji', 'shared/people.tji', '../../shared/people.tji'],
			['top.tji', 'plans/parts/build.tji', 'plans/parts/build.tji'],
		];
		for (const [from, target, name] of cases) {
			expect(includeName(from, target)).toBe(name);
			expect(resolveIncludePath(from, name, lookup)).toEqual({ ok: true, path: target });
		}
	});
});

describe('newFileProblem (phase-4.md 21; disks that ignore case)', () => {
	const files = ['plan.tjp', 'lib/People.tji', 'lib/deep/x.tji'];
	it('accepts a new path, in a new or an existing folder', () => {
		expect(newFileProblem('team.tji', files, 'include')).toBeNull();
		expect(newFileProblem('lib/team.tji', files, 'include')).toBeNull();
		expect(newFileProblem('parts/build.tji', files, 'include')).toBeNull();
		expect(newFileProblem('other.tjp', files, 'plan')).toBeNull();
	});
	it('refuses an invalid path or a wrong suffix for the kind', () => {
		expect(newFileProblem('/abs.tji', files, 'include')).toBe('invalid');
		expect(newFileProblem('a/../b.tji', files, 'include')).toBe('invalid');
		expect(newFileProblem('other.tjp', files, 'include')).toBe('bad-suffix');
		expect(newFileProblem('notes.TJI', files, 'plan')).toBe('bad-suffix');
	});
	it('refuses a file that exists in any letter case, or a folder spelled another way', () => {
		expect(newFileProblem('lib/People.tji', files, 'include')).toBe('exists');
		expect(newFileProblem('LIB/people.tji', files, 'include')).toBe('exists');
		expect(newFileProblem('Lib/team.tji', files, 'include')).toBe('clash');
		expect(newFileProblem('lib/Deep/y.tji', files, 'include')).toBe('clash');
		expect(newFileProblem('plan.tjp/a.tji', files, 'include')).toBe('clash');
		expect(newFileProblem('lib/deep.tji', ['lib/deep.tji/a.tji'], 'include')).toBe('clash');
	});
	it('refuses, for an include, a name addInclude could never write: macros, control characters', () => {
		for (const name of [
			'a${x}.tji',
			'a$(HOME).tji',
			'a\nb.tji',
			'a\rb.tji',
			'a\tb.tji',
			'a\u007fb.tji',
		]) {
			expect([name, newFileProblem(name, files, 'include')]).toEqual([name, 'unsafe']);
		}
		// A pulled file keeps the name it has (T7).
		expect(newFileProblem('a${x}.tji', files, 'plan')).toBeNull();
		expect(newFileProblem('$5 budget.tji', files, 'include')).toBeNull();
	});

	it('compares composed and decomposed accents as one name', () => {
		expect(newFileProblem('caf\u0065\u0301.tji', ['caf\u00e9.tji'], 'include')).toBe('exists');
	});
});
