// SPDX-License-Identifier: GPL-2.0-or-later
// What "Open from GitHub" picks from (listing.ts; phase-4.md 7.3, 11.1, 18.22) on the fake GitHub:
// the app's installations (an enterprise one by its slug) and their repositories, a token's
// repositories, branches across pages, and the folders of a branch that hold a .tjp file, also when
// GitHub truncates the recursive tree.
import { describe, expect, it } from 'vitest';
import { githubRig, type GitHubRig } from '../testing/github-rig';
import { MAX_TREE_CALLS, repoChoice } from './listing';

async function appAccount(r: GitHubRig, repos?: readonly string[]): Promise<string> {
	const flow = await r.client.auth.startDeviceFlow();
	r.gh.device.approve({ login: 'octo', ...(repos ? { repos } : {}) });
	const out = await flow.wait({ keep: 'device' });
	if (out.status !== 'signed-in') throw new Error(JSON.stringify(out));
	return out.account.account;
}

const TREE = {
	'plan.tjp': 'root plan',
	'README.md': 'x',
	'plans/a/one.tjp': 'a',
	'plans/a/two.tjp': 'b',
	'plans/a/parts/people.tji': 'c',
	'plans/b/deep/x.tjp': 'd',
	'docs/only.tji': 'e',
	'docs/upper.TJP': 'f',
};

describe('repositories (7.3)', () => {
	it('with the app: every installation and its repositories', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans' });
		r.gh.seedRepo({ owner: 'acme', name: 'roadmap' });
		r.gh.seedRepo({ owner: 'acme', name: 'Budget' });
		const account = await appAccount(r);
		const installs = await r.client.listing.installations(account);
		expect(installs.map((i) => [i.account, i.selection, i.permissions['contents']])).toEqual([
			['acme', 'all', 'write'],
			['octo', 'all', 'write'],
		]);
		const repos = await r.client.listing.repos(account);
		expect(repos.map((x) => [x.fullName, x.defaultBranch, x.canWrite])).toEqual([
			['acme/Budget', 'main', true],
			['acme/roadmap', 'main', true],
			['octo/plans', 'main', true],
		]);
		expect(r.gh.requestsOf('userRepos')).toHaveLength(0);
	});

	it('an enterprise installation without a login is named by its slug', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans' });
		const account = await appAccount(r);
		r.gh.failNext({
			endpoint: 'installations',
			status: 200,
			body: {
				total_count: 2,
				installations: [
					{
						id: 7,
						account: { slug: 'big-corp' },
						repository_selection: 'selected',
						permissions: {},
					},
					{ id: 8, account: null, repository_selection: 'all', permissions: {} },
				],
			},
		});
		expect(await r.client.listing.installations(account)).toEqual([
			{ id: 7, account: 'big-corp', selection: 'selected', permissions: {} },
		]);
	});

	it('with a token: the repositories it was given', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans' });
		r.gh.seedRepo({ owner: 'octo', name: 'notes' });
		const account = await r.signIn(undefined, { repos: ['octo/plans'] });
		expect((await r.client.listing.repos(account)).map((x) => x.fullName)).toEqual(['octo/plans']);
		expect(r.gh.requestsOf('installations')).toHaveLength(0);
		await expect(r.client.listing.repos('nobody')).rejects.toMatchObject({
			error: { kind: 'auth' },
		});
	});

	it('a repository without what a choice needs is left out; permissions may be absent', () => {
		expect(repoChoice({ name: 'x' })).toBeNull();
		expect(
			repoChoice({ name: 'x', owner: { login: 'o' }, default_branch: 'trunk', private: false }),
		).toEqual({
			owner: 'o',
			name: 'x',
			fullName: 'o/x',
			defaultBranch: 'trunk',
			private: false,
			canWrite: null,
			archived: false,
		});
	});
});

describe('branches', () => {
	it('lists every branch with its head, across pages', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: TREE });
		const account = await r.signIn();
		for (let i = 0; i < 120; i++) r.gh.branch('octo/plans', `b${String(i).padStart(3, '0')}`);
		const branches = await r.client.listing.branches(account, 'octo', 'plans');
		expect(branches).toHaveLength(121);
		expect(branches.find((b) => b.name === 'main')?.sha).toBe(r.gh.head('octo/plans'));
		expect(r.gh.requestsOf('branches')).toHaveLength(2);
	});
});

describe('plan folders (7.4, 18.22)', () => {
	it('lists each folder with a .tjp file and its plans', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: TREE });
		const account = await r.signIn();
		expect(await r.client.listing.planFolders(account, 'octo', 'plans', 'main')).toEqual([
			{ dir: '', plans: ['plan.tjp'] },
			{ dir: 'plans/a', plans: ['one.tjp', 'two.tjp'] },
			{ dir: 'plans/b/deep', plans: ['x.tjp'] },
		]);
	});

	it('walks the subtrees when GitHub truncates the listing, and lists the same', async () => {
		const r = githubRig({ fake: { maxTreeEntries: 6 } });
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: TREE });
		const account = await r.signIn();
		expect(await r.client.listing.planFolders(account, 'octo', 'plans', 'main')).toEqual([
			{ dir: '', plans: ['plan.tjp'] },
			{ dir: 'plans/a', plans: ['one.tjp', 'two.tjp'] },
			{ dir: 'plans/b/deep', plans: ['x.tjp'] },
		]);
		const trees = r.gh.requestsOf('tree');
		expect(trees.length).toBeGreaterThan(1);
		expect(trees[0]!.query).toEqual({ recursive: '1' });
	});

	it('is too-large when one folder alone is truncated, or the walk would not end', async () => {
		const r = githubRig({ fake: { maxTreeEntries: 2 } });
		r.gh.seedRepo({
			owner: 'octo',
			name: 'plans',
			files: { 'a.tjp': 'a', 'b.tjp': 'b', 'c.tjp': 'c' },
		});
		const account = await r.signIn();
		await expect(
			r.client.listing.planFolders(account, 'octo', 'plans', 'main'),
		).rejects.toMatchObject({
			error: { kind: 'too-large' },
		});
		// 201 folders: the root's whole listing is truncated, its own is not, and walking each
		// folder would take more than MAX_TREE_CALLS requests.
		const many: Record<string, string> = {};
		for (let i = 0; i <= MAX_TREE_CALLS; i++) many[`d${i}/x/p.tjp`] = String(i);
		const big = githubRig({ fake: { maxTreeEntries: 500 } });
		big.gh.seedRepo({ owner: 'octo', name: 'plans', files: many });
		const a2 = await big.signIn();
		await expect(big.client.listing.planFolders(a2, 'octo', 'plans', 'main')).rejects.toMatchObject(
			{
				error: { kind: 'too-large', detail: 'github: tree walk' },
			},
		);
		expect(big.gh.requestsOf('tree')).toHaveLength(MAX_TREE_CALLS);
	});

	it('an empty repository has none; a branch that is not there is not-found', async () => {
		const r = githubRig();
		r.gh.seedRepo({ owner: 'octo', name: 'plans', files: TREE });
		r.gh.seedRepo({ owner: 'octo', name: 'empty', empty: true });
		const account = await r.signIn();
		expect(await r.client.listing.planFolders(account, 'octo', 'empty', 'main')).toEqual([]);
		await expect(
			r.client.listing.planFolders(account, 'octo', 'plans', 'nope'),
		).rejects.toMatchObject({
			error: { kind: 'not-found' },
		});
	});
});
