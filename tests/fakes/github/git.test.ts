// SPDX-License-Identifier: GPL-2.0-or-later
// The fake's object ids are git's: blobs, nested trees and commits hash to what a real `git`
// computes, and a tree pushed through the fake's API equals `git write-tree` of the same files.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeGitHub } from './fake-github';
import { blobSha, makeCommit, makeTree } from './git';
import { push } from './testing';

let dir = '';

function git(args: string[], input?: Buffer | string, env: Record<string, string> = {}): string {
	return execFileSync('git', args, {
		cwd: dir,
		...(input === undefined ? {} : { input }),
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...env },
		encoding: 'utf8',
	}).trim();
}

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), 'fake-github-git-'));
	git(['init', '-q', '--initial-branch=main']);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SAMPLES: Record<string, Buffer> = {
	empty: Buffer.alloc(0),
	text: Buffer.from('project p "P" 2026-01-01 +1m\n'),
	bom: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('task t "T"\r\n')]),
	invalid: Buffer.from([0xff, 0xfe, 0xc3, 0x28, 0x00, 0x80]),
	every: Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
};

describe('object ids equal git', () => {
	for (const [name, data] of Object.entries(SAMPLES)) {
		it(`blob: ${name}`, () => {
			expect(blobSha(data)).toBe(git(['hash-object', '--stdin'], data));
		});
	}

	it('tree: git order puts "a.tjp" before "a/" and "a-b" before "a/", and nests', () => {
		const b = blobSha(SAMPLES['text'] as Buffer);
		git(['hash-object', '-w', '--stdin'], SAMPLES['text'] as Buffer);
		const inner = makeTree([
			{ name: 'x.tji', mode: '100644', sha: b },
			{ name: 'run.sh', mode: '100755', sha: b },
		]);
		const innerGit = git(['mktree'], `100644 blob ${b}\tx.tji\n100755 blob ${b}\trun.sh\n`);
		expect(inner.sha).toBe(innerGit);
		const outer = makeTree([
			{ name: 'a', mode: '40000', sha: inner.sha },
			{ name: 'a.tjp', mode: '100644', sha: b },
			{ name: 'a-b', mode: '100644', sha: b },
			{ name: 'ä', mode: '100644', sha: b },
		]);
		const outerGit = git(
			['mktree'],
			[
				`040000 tree ${innerGit}\ta`,
				`100644 blob ${b}\ta.tjp`,
				`100644 blob ${b}\ta-b`,
				`100644 blob ${b}\tä`,
			].join('\n') + '\n',
		);
		expect(outer.sha).toBe(outerGit);
	});

	it('commit: with and without a parent, and a message with no final newline', () => {
		const empty = git(['mktree'], '');
		const author = {
			name: 'Octo Cat',
			email: '1+octocat@users.noreply.github.com',
			time: 1767225600,
		};
		const env = {
			GIT_AUTHOR_NAME: author.name,
			GIT_AUTHOR_EMAIL: author.email,
			GIT_AUTHOR_DATE: `${author.time} +0000`,
			GIT_COMMITTER_NAME: author.name,
			GIT_COMMITTER_EMAIL: author.email,
			GIT_COMMITTER_DATE: `${author.time} +0000`,
		};
		const root = makeCommit({ tree: empty, parents: [], author, message: 'Initial\n\nbody' });
		const rootGit = git(['commit-tree', empty], 'Initial\n\nbody', env);
		expect(root.sha).toBe(rootGit);
		const child = makeCommit({ tree: empty, parents: [root.sha], author, message: 'Second\n' });
		expect(child.sha).toBe(git(['commit-tree', empty, '-p', rootGit], 'Second\n', env));
	});
});

describe('a tree pushed through the API', () => {
	it('is the tree git writes for the same files, nested directories included', async () => {
		const files: Record<string, Buffer> = {
			'plan.tjp': SAMPLES['text'] as Buffer,
			'inc/people.tji': SAMPLES['bom'] as Buffer,
			'inc/deep/x.tji': SAMPLES['invalid'] as Buffer,
			'Zeta.tji': SAMPLES['every'] as Buffer,
		};
		const gh = new FakeGitHub();
		gh.addToken('t', { login: 'me' });
		gh.seedRepo({ owner: 'me', name: 'plans', files: { 'plan.tjp': 'old\n' } });
		const { update, commit } = await push(gh, 't', 'me/plans', files);
		expect(update.status).toBe(200);

		const work = mkdtempSync(join(tmpdir(), 'fake-github-tree-'));
		try {
			for (const [p, data] of Object.entries(files)) {
				mkdirSync(dirname(join(work, p)), { recursive: true });
				writeFileSync(join(work, p), data);
			}
			const index = join(dir, 'index-pushed');
			const env = { GIT_INDEX_FILE: index, GIT_WORK_TREE: work };
			git(['add', '-A', '.'], undefined, env);
			const expected = git(['write-tree'], undefined, env);
			expect(gh.repo('me/plans').commit(commit)?.tree).toBe(expected);
		} finally {
			rmSync(work, { recursive: true, force: true });
		}
	});
});
