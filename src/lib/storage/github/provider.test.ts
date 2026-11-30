// SPDX-License-Identifier: GPL-2.0-or-later
// The GitHub provider's head, read, access and planNames (provider.ts; types.ts `StorageProvider`;
// phase-4.md 7.3, 7.4) on the fake GitHub: the conditional head (a 304 is free; WebKit's 200 with
// the same body gives the same head), the plan's files as exact bytes from one commit with every
// include in subfolders, limits from tree sizes before any content, truncated trees, blobs checked
// against their id, what is kept in memory, and access. Writes are in provider-write.test.ts, the
// error table in provider-errors.test.ts.
import { describe, expect, it } from 'vitest';
import { PLAN_LIMITS } from '../types';
import { bytes, githubRig, pushModes, text, TOKEN } from '../testing/github-rig';

const PLAN = {
	'plans/x/plan.tjp': 'project p "P" 2026-01-05 +1m\ninclude "parts/people.tji"\n',
	'plans/x/parts/people.tji': 'resource r "R"\n',
	'plans/x/parts/deep/tasks.tji': '﻿task t "T" {\r\n}\r\n',
	'plans/x/README.md': '# not a plan file\n',
	'plans/x/OLD.TJP': 'not a plan file by its case\n',
	'plans/other.tjp': 'outside the folder\n',
	'top.tji': 'outside\n',
};

async function seeded(o: Parameters<typeof githubRig>[0] = {}) {
	const r = githubRig(o);
	r.gh.seedRepo({ owner: 'octo', name: 'plans', files: PLAN });
	const account = await r.signIn();
	r.gh.clearRequests();
	return { ...r, account, loc: r.loc(account, { dir: 'plans/x' }) };
}

describe('head (7.3)', () => {
	it('is the branch head, asked again with If-None-Match: a 304 that costs no rate limit', async () => {
		const { gh, client, loc } = await seeded();
		const sha = gh.head('octo/plans');
		expect(await client.provider.head(loc)).toBe(sha);
		expect(await client.provider.head(loc)).toBe(sha);
		const refs = gh.requestsOf('ref');
		expect(refs.map((x) => x.status)).toEqual([200, 304]);
		expect(refs[0]!.headers['if-none-match']).toBeUndefined();
		expect(refs[1]!.headers['if-none-match']).toMatch(/^W\/"/);
		// Another device commits: the next head sees it.
		const theirs = gh.commit('octo/plans', { files: { 'plans/x/plan.tjp': 'two\n' } });
		expect(await client.provider.head(loc)).toBe(theirs);
		expect(gh.requestsOf('ref').map((x) => x.status)).toEqual([200, 304, 200]);
	});

	it('gives the same head where the browser turns the 304 into a 200 with the body (WebKit)', async () => {
		const r = githubRig({
			fetch: () => (i, init) => r.gh.handle(new Request(i, init), { fullBodyFor304: true }),
		});
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: PLAN });
		const loc = r.loc(await r.signIn());
		r.gh.clearRequests();
		const sha = r.gh.head('octo/plans');
		expect(await r.client.provider.head(loc)).toBe(sha);
		expect(await r.client.provider.head(loc)).toBe(sha);
		expect(r.gh.requestsOf('ref').map((x) => x.status)).toEqual([200, 304]);
	});

	it('is null for a branch that is not there, or an empty repository', async () => {
		const { gh, client, loc } = await seeded();
		expect(await client.provider.head({ ...loc, branch: 'gone' })).toBeNull();
		gh.seedRepo({ owner: 'octo', name: 'empty', empty: true });
		expect(await client.provider.head({ ...loc, repo: 'empty' })).toBeNull();
		expect(gh.requestsOf('ref').map((x) => x.status)).toEqual([404, 409]);
	});

	it('reads a branch whose name has slashes', async () => {
		const { gh, client, loc } = await seeded();
		const sha = gh.branch('octo/plans', 'feature/x/y');
		expect(await client.provider.head({ ...loc, branch: 'feature/x/y' })).toBe(sha);
	});
});

describe('read (7.3, 7.4)', () => {
	it('gives the plan files under dir as stored, every include in subfolders, from one commit', async () => {
		const { gh, client, loc } = await seeded();
		const s = await client.provider.read(loc);
		expect(s.revision).toBe(gh.head('octo/plans'));
		expect([...s.files.keys()]).toEqual(['parts/deep/tasks.tji', 'parts/people.tji', 'plan.tjp']);
		for (const [p, b] of s.files)
			expect(text(b), p).toBe(PLAN[`plans/x/${p}` as keyof typeof PLAN]);
		// The BOM and the CRLF are bytes like any other.
		expect([...s.files.get('parts/deep/tasks.tji')!.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		expect(s.author).toBe('octo');
		expect(s.at).toBe(Date.UTC(2026, 0, 1));
	});

	it('reads the repository root, and bytes that are not UTF-8 as they are', async () => {
		const r = githubRig();
		const raw = new Uint8Array([0x74, 0xff, 0xfe, 0x0a, 0x00, 0x80]);
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'a.tjp': raw, 'b/c.tji': 'x' } });
		const s = await r.client.provider.read(r.loc(await r.signIn()));
		expect([...s.files.keys()]).toEqual(['a.tjp', 'b/c.tji']);
		expect(s.files.get('a.tjp')).toEqual(raw);
	});

	it('leaves out links, submodules and files that are not plan files', async () => {
		const { gh, client, loc } = await seeded();
		await pushModes(gh, [
			{ path: 'plans/x/link.tji', mode: '120000', data: 'parts/people.tji' },
			{ path: 'plans/x/run.tji', mode: '100755', data: 'task u "U"\n' },
		]);
		const s = await client.provider.read(loc);
		expect([...s.files.keys()]).toEqual([
			'parts/deep/tasks.tji',
			'parts/people.tji',
			'plan.tjp',
			'run.tji',
		]);
	});

	it('is not-found for a folder or a branch that is not there', async () => {
		const { client, loc } = await seeded();
		await expect(client.provider.read({ ...loc, dir: 'plans/nope' })).rejects.toMatchObject({
			error: { kind: 'not-found', detail: 'github: no such folder' },
		});
		await expect(client.provider.read({ ...loc, dir: 'plans/x/plan.tjp' })).rejects.toMatchObject({
			error: { kind: 'not-found' },
		});
		await expect(client.provider.read({ ...loc, branch: 'nope' })).rejects.toMatchObject({
			error: { kind: 'not-found', detail: 'github: no such branch' },
		});
	});

	it('checks the limits from the tree before fetching any content', async () => {
		const cases: [string, Record<string, string | Uint8Array>][] = [
			[
				'files',
				Object.fromEntries(
					Array.from({ length: PLAN_LIMITS.files + 1 }, (_, i) => [`d/f${i}.tji`, 'x']),
				),
			],
			['file', { 'd/big.tji': new Uint8Array(PLAN_LIMITS.fileBytes + 1) }],
			[
				'total',
				Object.fromEntries(
					Array.from({ length: 5 }, (_, i) => [
						`d/p${i}.tji`,
						new Uint8Array(PLAN_LIMITS.fileBytes - i),
					]),
				),
			],
		];
		for (const [limit, files] of cases) {
			const r = githubRig();
			r.gh.seedRepo({ owner: 'octo', name: 'plans', files });
			const loc = r.loc(await r.signIn(), { dir: 'd' });
			await expect(r.client.provider.read(loc), limit).rejects.toMatchObject({
				error: { kind: 'too-large', detail: `github: past the ${limit} limit` },
			});
			expect(r.gh.requestsOf('blob'), limit).toHaveLength(0);
		}
	});

	it('is too-large when GitHub truncates the folder’s listing', async () => {
		const { client, loc } = await seeded({ fake: { maxTreeEntries: 3 } });
		await expect(client.provider.read(loc)).rejects.toMatchObject({ error: { kind: 'too-large' } });
	});

	it('refuses a blob that is not the one named, or not in base64', async () => {
		const a = await seeded();
		a.gh.failNext({
			endpoint: 'blob',
			status: 200,
			body: {
				sha: 'x',
				size: 5,
				encoding: 'base64',
				content: Buffer.from('other').toString('base64'),
			},
		});
		await expect(a.client.provider.read(a.loc)).rejects.toMatchObject({
			error: { kind: 'server', detail: 'github: blob does not match its id' },
		});
		// A fresh fake: the first read's other blobs may still be on their way to this one.
		const b = await seeded();
		b.gh.failNext({
			endpoint: 'blob',
			status: 200,
			body: { sha: 'x', size: 1, encoding: 'utf-8', content: 'x' },
		});
		await expect(b.client.provider.read(b.loc)).rejects.toMatchObject({
			error: { kind: 'server', detail: 'github: blob not in base64' },
		});
	});

	it('fetches each blob once; a pull after a commit elsewhere fetches only what changed', async () => {
		const { gh, client, loc } = await seeded();
		gh.commit('octo/plans', { files: { 'plans/x/copy.tji': PLAN['plans/x/parts/people.tji'] } });
		const s = await client.provider.read(loc);
		expect(s.files.get('copy.tji')).toEqual(s.files.get('parts/people.tji'));
		expect(s.files.get('copy.tji')).not.toBe(s.files.get('parts/people.tji'));
		expect(gh.requestsOf('blob')).toHaveLength(3);
		gh.clearRequests();
		await client.provider.read(loc);
		expect(gh.requestsOf('blob')).toHaveLength(0);
		expect(gh.requestsOf('commit')).toHaveLength(0);
		gh.commit('octo/plans', { files: { 'plans/x/plan.tjp': 'changed\n' } });
		const after = await client.provider.read(loc);
		expect(text(after.files.get('plan.tjp'))).toBe('changed\n');
		expect(gh.requestsOf('blob')).toHaveLength(1);
		// What a caller does with the bytes never reaches what is kept.
		after.files.get('plan.tjp')!.fill(0);
		expect(text((await client.provider.read(loc)).files.get('plan.tjp'))).toBe('changed\n');
	});
});

describe('access (6.1)', () => {
	it('is signed-out without a credential, granted with one', async () => {
		const { client, loc } = await seeded();
		expect(await client.provider.access({ ...loc, account: '999' })).toBe('signed-out');
		expect(await client.provider.requestAccess({ ...loc, account: '999' })).toBe('signed-out');
		expect(await client.provider.access(loc)).toBe('granted');
		expect(await client.provider.requestAccess(loc)).toBe('granted');
	});

	it('is denied for a repository the account cannot see, until it can', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: PLAN });
		r.gh.seedRepo({ owner: 'other', name: 'secret', files: PLAN });
		const account = await r.signIn(undefined, { repos: ['octo/plans'] });
		const loc = r.loc(account, { owner: 'other', repo: 'secret' });
		expect(await r.client.provider.requestAccess(loc)).toBe('denied');
		expect(await r.client.provider.access(loc)).toBe('denied');
		r.gh.addToken(TOKEN, { login: 'octo' }); // now given every repository
		expect(await r.client.provider.requestAccess(loc)).toBe('granted');
		expect(await r.client.provider.access(loc)).toBe('granted');
	});

	it('offline, answers from what is stored', async () => {
		const { gh, client, loc } = await seeded();
		gh.setOffline(true);
		expect(await client.provider.requestAccess(loc)).toBe('granted');
		gh.failNext({ endpoint: 'branches', status: 403 });
		gh.setOffline(false);
		expect(await client.provider.requestAccess(loc)).toBe('denied');
	});
});

describe('planNames', () => {
	it('lists every plan-like name under the folder, in any case', async () => {
		const { client, loc } = await seeded();
		expect(await client.provider.planNames(loc)).toEqual([
			'OLD.TJP',
			'parts/deep/tasks.tji',
			'parts/people.tji',
			'plan.tjp',
		]);
		expect(await client.provider.planNames({ ...loc, dir: 'new/folder' })).toEqual([]);
		await expect(client.provider.planNames({ ...loc, branch: 'nope' })).rejects.toMatchObject({
			error: { kind: 'not-found' },
		});
	});
});

describe('bytes', () => {
	it('the rig’s helpers are UTF-8', () => {
		expect(text(bytes('é'))).toBe('é');
	});
});
