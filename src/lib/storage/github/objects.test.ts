// SPDX-License-Identifier: GPL-2.0-or-later
// Reading git objects with what is kept in memory (objects.ts): the LRU by count and by weight,
// the pool's limit and its stop after a failure, the conditional head's ETag per location and
// account, a folder walked a level at a time, and commits and trees fetched once.
import { describe, expect, it } from 'vitest';
import { githubRig } from '../testing/github-rig';
import { createNet } from '../net';
import { createGitHubApi } from './api';
import { createGitObjects, Lru, pool } from './objects';

describe('Lru', () => {
	it('forgets the least recently used past its count', () => {
		const l = new Lru<number>(2);
		l.set('a', 1);
		l.set('b', 2);
		l.get('a');
		l.set('c', 3);
		expect([l.get('a'), l.get('b'), l.get('c')]).toEqual([1, undefined, 3]);
	});

	it('forgets by weight, and keeps nothing heavier than all of it', () => {
		const l = new Lru<Uint8Array>(10, (b) => b.length);
		l.set('a', new Uint8Array(4));
		l.set('b', new Uint8Array(4));
		l.set('c', new Uint8Array(4));
		expect(l.get('a')).toBeUndefined();
		expect(l.get('b')?.length).toBe(4);
		l.set('huge', new Uint8Array(11));
		expect(l.get('huge')).toBeUndefined();
		l.set('b', new Uint8Array(1));
		expect(l.get('b')?.length).toBe(1);
	});
});

describe('pool', () => {
	it('runs at most n at once and every item once', async () => {
		let running = 0;
		let most = 0;
		const done: number[] = [];
		await pool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
			running++;
			most = Math.max(most, running);
			await new Promise((r) => setTimeout(r, 1));
			running--;
			done.push(n);
		});
		expect(most).toBe(3);
		expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
	});

	it('starts no new item after a failure', async () => {
		const started: number[] = [];
		await expect(
			pool([1, 2, 3, 4, 5], 1, async (n) => {
				started.push(n);
				if (n === 2) throw new Error('two');
			}),
		).rejects.toThrow('two');
		expect(started).toEqual([1, 2]);
	});
});

describe('git objects', () => {
	async function setup() {
		const r = githubRig();
		r.gh.seedRepo({
			owner: 'octo',
			name: 'plans',
			files: { 'a/b/c/plan.tjp': 'x', 'a/other.tji': 'y' },
		});
		const account = await r.signIn();
		// The client's own API is inside its provider: build one over the same fake and tokens.
		const api = createGitHubApi(
			createNet({ fetch: r.gh.fetch, online: () => true }),
			r.client.auth,
		);
		r.gh.clearRequests();
		return { ...r, git: createGitObjects(api), loc: r.loc(account, { dir: 'a/b/c' }) };
	}

	it('keeps an ETag per location: another branch or account asks afresh', async () => {
		const { gh, git, loc } = await setup();
		gh.branch('octo/plans', 'dev');
		await git.head(loc);
		await git.head(loc);
		await git.head({ ...loc, branch: 'dev' });
		await git.head({ ...loc, account: '1' }).catch(() => null);
		const refs = gh.requestsOf('ref');
		expect(refs.map((x) => x.headers['if-none-match'] !== undefined)).toEqual([false, true, false]);
		expect(refs.map((x) => x.status)).toEqual([200, 304, 200]);
	});

	it('walks to the folder a level at a time, then lists it whole; each object once', async () => {
		const { gh, git, loc } = await setup();
		const head = (await git.head(loc)) ?? '';
		const c = await git.commit(loc, head);
		const dir = await git.dir(loc, c.tree);
		expect(dir).not.toBeNull();
		expect((await git.files(loc, dir)).map((e) => e.path)).toEqual(['plan.tjp']);
		expect(await git.dir({ ...loc, dir: 'a/nope' }, c.tree)).toBeNull();
		expect(await git.files(loc, null)).toEqual([]);
		await git.commit(loc, head);
		await git.dir(loc, c.tree);
		await git.files(loc, dir);
		expect(gh.requestsOf('commit')).toHaveLength(1);
		expect(gh.requestsOf('tree').map((t) => t.query['recursive'] ?? '-')).toEqual([
			'-',
			'-',
			'-',
			'1',
		]);
	});

	it('a 304 with no head held is server; `moved` holds the head a write made', async () => {
		const { gh, git, loc } = await setup();
		gh.failNext({ endpoint: 'ref', status: 304 });
		await expect(git.head(loc)).rejects.toMatchObject({ error: { kind: 'server' } });
		git.moved(loc, 'f'.repeat(40));
		expect(await git.head(loc)).toBe(gh.head('octo/plans'));
		expect(gh.requestsOf('ref').at(-1)?.headers['if-none-match']).toBeUndefined();
	});
});
