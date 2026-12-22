// SPDX-License-Identifier: GPL-2.0-or-later
// A plan's past versions and new branches on the fake GitHub (phase-4.md 44, T42).
import { beforeEach, describe, expect, it } from 'vitest';
import { githubRig, text, type GitHubRig } from '../testing/github-rig';
import type { GitHubLocation } from '../types';
import { VERSIONS_PAGE } from './versions';

let rig: GitHubRig;
let loc: GitHubLocation;
const head = (branch = 'main') => rig.gh.head('octo/plans', branch) ?? '';

beforeEach(async () => {
	rig = githubRig();
	rig.gh.seedRepo({
		owner: 'octo',
		name: 'plans',
		files: { 'demo/plan.tjp': 'one', 'other/x.tjp': 'x' },
		message: 'First\n\nWith a body.',
	});
	loc = rig.loc(await rig.signIn(), { dir: 'demo' });
});

const commit = (files: Record<string, string>, message: string) =>
	rig.gh.commit('octo/plans', { files, message, author: 'ana' });

describe('list', () => {
	it('lists only the commits that touched the folder, newest first, with who and when', async () => {
		commit({ 'demo/plan.tjp': 'two' }, 'Second');
		commit({ 'other/x.tjp': 'y' }, 'Elsewhere');
		commit({ 'demo/a.tji': 'a' }, 'Third');
		const p = await rig.client.versions.list(loc, head(), 1);
		expect(p.versions.map((v) => v.message)).toEqual(['Third', 'Second', 'First\n\nWith a body.']);
		expect(p.more).toBe(false);
		expect(p.versions[0]).toMatchObject({ sha: head(), author: 'ana' });
		expect(p.versions[0]?.at).toBeGreaterThan(0);
		expect(p.versions[2]?.parents).toEqual([]);
	});

	it('gives a long history a page at a time', async () => {
		for (let i = 0; i < VERSIONS_PAGE; i++) commit({ 'demo/plan.tjp': `v${i}` }, `v${i}`);
		const one = await rig.client.versions.list(loc, head(), 1);
		const two = await rig.client.versions.list(loc, head(), 2);
		expect([one.versions.length, one.more]).toEqual([VERSIONS_PAGE, true]);
		expect(two.versions.map((v) => v.message)).toEqual(['First\n\nWith a body.']);
		expect(two.more).toBe(false);
	});

	it('reads a version as it was, from any of its commits', async () => {
		const first = head();
		commit({ 'demo/plan.tjp': 'two', 'demo/a.tji': 'a' }, 'Second');
		const old = await rig.client.provider.read(loc, undefined, first);
		expect(old.revision).toBe(first);
		expect([...old.files].map(([p, b]) => [p, text(b)])).toEqual([['plan.tjp', 'one']]);
	});
});

describe('createBranch', () => {
	it('makes a branch at the commit, and moves no other', async () => {
		const first = head();
		commit({ 'demo/plan.tjp': 'two' }, 'Second');
		const now = head();
		expect(await rig.client.versions.createBranch(loc, 'try/it', first)).toBe('made');
		expect([head('try/it'), head()]).toEqual([first, now]);
	});

	it('says that a name is taken, wherever that branch is', async () => {
		expect(await rig.client.versions.createBranch(loc, 'main', head())).toBe('exists');
		expect(await rig.client.versions.createBranch(loc, 'a', head())).toBe('made');
		commit({ 'demo/plan.tjp': 'two' }, 'Second');
		expect(await rig.client.versions.createBranch(loc, 'a', head())).toBe('exists');
	});

	it('rejects with GitHub’s refusal, not `exists`', async () => {
		rig.gh.failNext({ endpoint: 'createRef', status: 403 });
		await expect(rig.client.versions.createBranch(loc, 'b', head())).rejects.toMatchObject({
			error: { kind: 'permission' },
		});
		rig.gh.failNext({ endpoint: 'createRef', status: 422 });
		await expect(rig.client.versions.createBranch(loc, 'b', head())).rejects.toMatchObject({
			error: { kind: 'server' },
		});
	});
});
