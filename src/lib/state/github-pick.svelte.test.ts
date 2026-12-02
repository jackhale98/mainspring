// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// Over 400 lines: one test per step and state of the pick (github-pick.svelte.ts), on one fake.
// Picking a repository, a branch and a folder, then opening or saving (github-pick.svelte.ts;
// phase-4.md 7.3, 18.22; T15), in the app state, on the fake GitHub: the repositories the account can
// write to (archived ones are listed and cannot be picked), the default branch first, the folders with a
// plan, one plan opening at once and several asking which (remembered for the location), a folder with
// no plan offering "New plan here", Save to GitHub… into a folder without plan files and never over
// one, an empty repository, and the failures said as data (offline, rate-limited, signed out).
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepoChoice } from '../storage/github/listing';
import { githubClient } from '../storage/github/github-shared';
import { githubRig, TOKEN } from '../storage/testing/github-rig';
import type { GitHubLocation } from '../storage/types';
import { FakeEngineClient } from '../workspace/testing/fake-engine-client';
import { PickState, isTaken, rowOf, suggestFolder, type PickProblem } from './github-pick.svelte';
import { browser, disposeOpened, ready } from './plan-files-testing';

afterEach(() => disposeOpened());

const PLAN = 'project p "P" 2027-01-04 +1m\ntask t "T" {\n  effort 1d\n}\n';
const OTHER = 'project q "Q" 2027-01-04 +1m\ntask u "U" {\n  effort 2d\n}\n';

async function setup(
	o: {
		mode?: 'open' | 'save';
		online?: () => boolean;
		files?: Record<string, string>;
	} = {},
) {
	const r = githubRig(o.online ? { online: o.online } : {});
	githubClient(r.client);
	r.gh.seedRepo({
		owner: 'octo',
		name: 'home',
		files: o.files ?? {
			'README.md': '# home\n',
			'one/plan.tjp': PLAN,
			'many/a.tjp': PLAN,
			'many/b.tjp': OTHER,
			'many/parts/x.tji': 'resource r "R"\n',
		},
	});
	r.gh.seedRepo({ owner: 'octo', name: 'old', archived: true, files: { 'plan.tjp': PLAN } });
	r.gh.seedRepo({ owner: 'octo', name: 'void', empty: true });
	const account = await r.signIn();
	const b = browser(undefined, { client: () => new FakeEngineClient() });
	const app = await ready(b.tab());
	const done = vi.fn<(ok: boolean, loc: GitHubLocation) => void>();
	const pick = new PickState({
		client: () => Promise.resolve(r.client),
		app,
		mode: o.mode ?? 'open',
		account: () => account,
		done,
	});
	return { r, b, app, pick, done, account };
}

const repoNamed = (p: PickState, name: string): RepoChoice => {
	const found = p.repos.state === 'ready' ? p.repos.items.find((x) => x.name === name) : undefined;
	if (!found) throw new Error(`no repo ${name}`);
	return found;
};

describe('pure rules', () => {
	it('rows: an archived repository, or one the account cannot write, is not pickable', () => {
		const repo = (o: Partial<RepoChoice>): RepoChoice => ({
			owner: 'o',
			name: 'n',
			fullName: 'o/n',
			defaultBranch: 'main',
			private: true,
			canWrite: true,
			archived: false,
			...o,
		});
		expect(rowOf(repo({}))).toBe('ok');
		expect(rowOf(repo({ canWrite: null }))).toBe('ok');
		expect(rowOf(repo({ canWrite: false }))).toBe('read-only');
		expect(rowOf(repo({ archived: true }))).toBe('archived');
		expect(rowOf(repo({}), new Set(['o/n']))).toBe('read-only');
	});

	it('a folder is taken when a plan file is in it or below it', () => {
		const folders = [{ dir: 'plans/a', plans: ['plan.tjp'] }];
		expect(isTaken('plans/a', folders)).toBe(true);
		expect(isTaken('plans', folders)).toBe(true);
		expect(isTaken('', folders)).toBe(true);
		expect(isTaken('plans/ab', folders)).toBe(false);
		expect(isTaken('plans/a/sub', folders)).toBe(false);
		expect(isTaken('', [])).toBe(false);
		// Case is not told apart.
		expect(isTaken('Plans/A', folders)).toBe(true);
		expect(isTaken('PLANS', folders)).toBe(true);
	});

	it('suggests a folder from the plan name', () => {
		expect(suggestFolder('Kitchen plan (new)')).toBe('kitchen-plan');
		expect(suggestFolder('Tutorial (copy)')).toBe('tutorial');
		expect(suggestFolder('Café Ünï!')).toBe('cafe-uni');
		expect(suggestFolder('()')).toBe('');
	});
});

describe('the repositories', () => {
	it('lists the account’s repositories, archived ones marked, and picks one with its default branch', async () => {
		const { r, pick } = await setup();
		r.gh.branch('octo/home', 'dev');
		r.gh.branch('octo/home', 'release/1');
		await pick.loadRepos();
		expect(pick.repos.state).toBe('ready');
		expect(pick.shown.map((x) => [x.fullName, rowOf(x)])).toEqual([
			['octo/home', 'ok'],
			['octo/old', 'archived'],
			['octo/void', 'ok'],
		]);
		// An archived repository cannot be picked.
		await pick.chooseRepo(repoNamed(pick, 'old'));
		expect(pick.repo).toBeNull();

		await pick.chooseRepo(repoNamed(pick, 'home'));
		expect(pick.repo?.fullName).toBe('octo/home');
		expect(pick.branch).toBe('main');
		expect(pick.branches.state === 'ready' && pick.branches.items.map((b) => b.name)).toEqual([
			'main',
			'dev',
			'release/1',
		]);
		expect(pick.folders.state === 'ready' && pick.folders.items.map((f) => f.dir)).toEqual([
			'many',
			'one',
		]);
	});

	it('filters by name', async () => {
		const { pick } = await setup();
		await pick.loadRepos();
		pick.filter = ' OLD';
		expect(pick.shown.map((x) => x.name)).toEqual(['old']);
		pick.filter = 'zzz';
		expect(pick.shown).toEqual([]);
	});

	it('says offline, rate-limited and signed-out as errors, not as an empty list', async () => {
		let on = true;
		const off = await setup({ online: () => on });
		on = false;
		await off.pick.loadRepos();
		expect(off.pick.repos).toMatchObject({ state: 'error', error: { kind: 'offline' } });

		const lim = await setup();
		lim.r.gh.rateLimited({ endpoint: 'userRepos', times: 5 });
		await lim.pick.loadRepos();
		expect(lim.pick.repos).toMatchObject({ state: 'error', error: { kind: 'rate-limited' } });

		const out = await setup();
		out.r.gh.expireToken(TOKEN);
		await out.pick.loadRepos();
		expect(out.pick.repos).toMatchObject({ state: 'error', error: { kind: 'auth' } });
	});

	it('an account that reaches no repository gets an empty list', async () => {
		const { r, pick } = await setup();
		r.gh.tokens.get(TOKEN)!.repos = new Set<string>();
		await pick.loadRepos();
		expect(pick.repos).toEqual({ state: 'ready', items: [] });
	});

	it('an empty repository is said, and nothing is listed for it', async () => {
		const { pick } = await setup();
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'void'));
		expect(pick.problem).toEqual<PickProblem>({ kind: 'empty' });
		expect(pick.folders).toEqual({ state: 'idle' });
	});
});

describe('the branch and the folder', () => {
	it('lists the folders of another branch when it is chosen', async () => {
		const { r, pick } = await setup();
		r.gh.branch('octo/home', 'dev');
		r.gh.commit('octo/home', { branch: 'dev', files: { 'extra/plan.tjp': PLAN } });
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'home'));
		await pick.chooseBranch('dev');
		expect(pick.branch).toBe('dev');
		expect(pick.folders.state === 'ready' && pick.folders.items.map((f) => f.dir)).toEqual([
			'extra',
			'many',
			'one',
		]);
	});

	it('refuses a folder that is not a plain path, and a location that is not valid', async () => {
		const { pick } = await setup();
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'home'));
		pick.dirText = 'one';
		expect(pick.location).toMatchObject({
			owner: 'octo',
			repo: 'home',
			branch: 'main',
			dir: 'one',
		});
		for (const bad of ['a/../b', 'a//b', '.git', 'a\\b']) {
			pick.dirText = bad;
			expect(pick.dir.ok, bad).toBe(false);
			expect(pick.location, bad).toBeNull();
		}
		pick.dirText = '';
		expect(pick.location?.dir).toBe('');
	});

	it('a folder that cannot be listed leaves the field usable', async () => {
		const { r, pick } = await setup();
		await pick.loadRepos();
		r.gh.failNext({ endpoint: 'tree', status: 403, times: 5 });
		await pick.chooseRepo(repoNamed(pick, 'home'));
		expect(pick.folders.state).toBe('error');
		pick.dirText = 'one';
		expect(pick.location?.dir).toBe('one');
	});
});

describe('Open', () => {
	it('opens a folder with one plan at once, kept with GitHub as its location', async () => {
		const { r, app, pick, done } = await setup();
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'home'));
		pick.dirText = 'one';
		await pick.open();
		expect(done).toHaveBeenCalledWith(true, expect.objectContaining({ dir: 'one' }));
		expect(app.planLocation).toMatchObject({ kind: 'github', repo: 'home', dir: 'one' });
		expect(app.planLabel).toBe('home/one');
		expect(
			r.gh.requestsOf('createBlob').filter((q) => (q.body as { content: string }).content !== ''),
		).toHaveLength(0);
	});

	it('asks which plan of several, and remembers the choice for the location', async () => {
		const { app, pick, done } = await setup();
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'home'));
		pick.dirText = 'many';
		const opening = pick.open();
		await vi.waitFor(() => expect(pick.question).not.toBeNull());
		expect(pick.question?.plans).toEqual(['a.tjp', 'b.tjp']);
		expect(pick.question?.where).toBe('home/many');
		pick.answer('b.tjp');
		await opening;
		expect(done).toHaveBeenCalledTimes(1);
		expect(app.workspace?.snapshot().entry).toBe('b.tjp');
		expect(pick.question).toBeNull();
	});

	it('opens the plan kept for a location without asking again', async () => {
		const { app, pick } = await setup();
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'home'));
		pick.dirText = 'many';
		const first = pick.open();
		await vi.waitFor(() => expect(pick.question).not.toBeNull());
		pick.answer('b.tjp');
		await first;
		const key = app.planKey;
		pick.dirText = 'many';
		const second = pick.open();
		await second;
		expect(pick.question).toBeNull();
		expect(app.planKey).toBe(key);
		expect(app.workspace?.snapshot().entry).toBe('b.tjp');
	});

	it('stays where it was when the question is cancelled', async () => {
		const { app, pick, done } = await setup();
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'home'));
		pick.dirText = 'many';
		const opening = pick.open();
		await vi.waitFor(() => expect(pick.question).not.toBeNull());
		pick.answer(null);
		await opening;
		expect(done).not.toHaveBeenCalled();
		expect(pick.problem).toBeNull();
		expect(pick.working).toBeNull();
		expect(app.planLocation.kind).toBe('browser');
	});

	it('says a folder holds no plan, and "New plan here" makes one there', async () => {
		const { r, app, pick, done } = await setup();
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'home'));
		pick.dirText = 'plans/fresh';
		await pick.open();
		expect(pick.problem).toEqual<PickProblem>({ kind: 'no-plan' });
		expect(done).not.toHaveBeenCalled();

		await pick.newPlanHere();
		expect(done).toHaveBeenCalledWith(true, expect.objectContaining({ dir: 'plans/fresh' }));
		expect(app.planLocation).toMatchObject({ kind: 'github', dir: 'plans/fresh' });
		expect(r.gh.text('octo/home', 'plans/fresh/plan.tjp')).toMatch(/^project /);
		// One commit for the new plan, and everything else is as it was.
		expect(r.gh.history('octo/home')).toHaveLength(2);
		expect(r.gh.text('octo/home', 'one/plan.tjp')).toBe(PLAN);
	});

	it('says a failure in data: the folder is gone, the sign-in is gone', async () => {
		const { r, pick } = await setup();
		await pick.loadRepos();
		await pick.chooseRepo(repoNamed(pick, 'home'));
		pick.dirText = 'one';
		r.gh.failNext({ endpoint: 'ref', status: 500, times: 4 });
		await pick.open();
		expect(pick.problem).toMatchObject({ kind: 'error', error: { kind: 'server' } });
		r.gh.expireToken(TOKEN);
		await pick.open();
		expect(pick.problem).toEqual<PickProblem>({ kind: 'signed-out' });
	});
});

describe('Save to GitHub…', () => {
	async function withPlan() {
		const s = await setup({ mode: 'save' });
		expect(await s.app.openNewPlan({ name: 'Kitchen', start: '2027-01-04', timezone: null })).toBe(
			true,
		);
		await s.pick.loadRepos();
		await s.pick.chooseRepo(repoNamed(s.pick, 'home'));
		return s;
	}

	it('suggests a folder from the plan, and writes the plan there as one commit', async () => {
		const { r, app, pick, done } = await withPlan();
		expect(pick.dirText).toBe('kitchen');
		expect(pick.taken).toBe(false);
		const before = r.gh.history('octo/home').length;
		await pick.save();
		expect(done).toHaveBeenCalledWith(true, expect.objectContaining({ dir: 'kitchen' }));
		expect(r.gh.history('octo/home')).toHaveLength(before + 1);
		expect(r.gh.text('octo/home', 'kitchen/plan.tjp')).toMatch(/Kitchen/);
		expect(app.planLocation).toMatchObject({ kind: 'github', repo: 'home', dir: 'kitchen' });
		expect(app.planLabel).toBe('home/kitchen');
		const c = r.gh.repo('octo/home').commit(r.gh.head('octo/home') ?? '');
		expect(c?.message).toMatch(/^Add plan home\/kitchen/);
	});

	it('refuses a folder that holds plan files, by the listing and by GitHub, and writes nothing', async () => {
		const { r, pick, done } = await withPlan();
		pick.dirText = 'one';
		expect(pick.taken).toBe(true);
		const head = r.gh.head('octo/home');
		await pick.save();
		expect(done).not.toHaveBeenCalled();
		expect(r.gh.head('octo/home')).toBe(head);

		// Another device put a plan there after the listing: GitHub's own check says so.
		pick.dirText = 'late';
		expect(pick.taken).toBe(false);
		r.gh.commit('octo/home', { files: { 'late/plan.tjp': OTHER } });
		await pick.save();
		expect(pick.problem).toEqual<PickProblem>({ kind: 'exists', files: ['plan.tjp'] });
		expect(r.gh.text('octo/home', 'late/plan.tjp')).toBe(OTHER);
		expect(done).not.toHaveBeenCalled();
	});

	it('takes a parent of a plan folder as taken too', async () => {
		const { pick } = await withPlan();
		pick.dirText = 'many';
		expect(pick.taken).toBe(true);
		pick.dirText = '';
		expect(pick.taken).toBe(true);
	});

	it('says an account that cannot write, and a signed-out account', async () => {
		const w = await withPlan();
		w.r.gh.tokens.get(TOKEN)!.contents = 'read';
		await w.pick.save();
		expect(w.pick.problem).toMatchObject({ kind: 'error', error: { kind: 'permission' } });
		w.r.gh.expireToken(TOKEN);
		await w.pick.save();
		expect(w.pick.problem).toEqual<PickProblem>({ kind: 'signed-out' });
	});

	it('says an account shut out of the repository as denied, not as signed out (N4)', async () => {
		const w = await withPlan();
		w.r.gh.tokens.get(TOKEN)!.repos = new Set<string>();
		await w.r.client.provider.requestAccess(w.pick.location!);
		await w.pick.save();
		expect(w.pick.problem).toEqual<PickProblem>({ kind: 'denied' });
	});

	it('keeps the plan in this browser when the save fails', async () => {
		const { r, app, pick } = await withPlan();
		r.gh.failNext({ endpoint: 'createCommit', status: 500, times: 8 });
		await pick.save();
		expect(pick.problem).toMatchObject({ kind: 'error', error: { kind: 'server' } });
		expect(app.planLocation).toEqual({ kind: 'browser' });
		expect(app.planLabel).toMatch(/Kitchen/);
	});
});
