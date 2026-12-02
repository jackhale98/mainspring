// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// Open from GitHub and Save to GitHub… as the app does them (plan-files-github.ts; phase-4.md 7.3, 18.11,
// 18.22; T15), on the fake GitHub: a location that is not valid reaches nothing; a folder that is not there answers no (and
// reports why); Save refuses a plan only at a provider already, a read-only
// tab and an account that is signed out; paths that differ only by case are refused; the plan stays in
// this browser when nothing was written.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { githubClient } from '../storage/github/github-shared';
import { githubRig, TOKEN } from '../storage/testing/github-rig';
import type { GitHubLocation } from '../storage/types';
import { FakeEngineClient } from '../workspace/testing/fake-engine-client';
import { browser, disposeOpened, ready } from './plan-files-testing';
import type { GitHubOpen } from './plan-files-github';

afterEach(() => disposeOpened());

const PLAN = 'project p "P" 2027-01-04 +1m\n';

async function setup() {
	const r = githubRig();
	githubClient(r.client);
	r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'one/plan.tjp': PLAN } });
	const account = await r.signIn();
	const b = browser(undefined, { client: () => new FakeEngineClient() });
	const app = await ready(b.tab());
	await app.openNewPlan({ name: 'Mine', start: '2027-01-04', timezone: null });
	return { r, b, app, account, loc: (o: Partial<GitHubLocation> = {}) => r.loc(account, o) };
}

describe('Open', () => {
	it('refuses a location that is not valid before anything is asked of GitHub', async () => {
		const { r, app, loc } = await setup();
		r.gh.clearRequests();
		const seen: GitHubOpen[] = [];
		for (const bad of [{ dir: 'a/../b' }, { owner: 'a b' }, { branch: 'x..y' }]) {
			expect(await app.openGitHub(loc(bad), { report: (x) => seen.push(x) })).toBe(false);
		}
		expect(seen.every((x) => x.kind === 'failed')).toBe(true);
		expect(r.gh.requests).toHaveLength(0);
		expect(app.planLocation.kind).toBe('browser');
	});

	it('answers no for a folder that is not there or has no plan, with or without a report', async () => {
		const { app, loc } = await setup();
		const seen: GitHubOpen[] = [];
		expect(await app.openGitHub(loc({ dir: 'nothing-here' }))).toBe(false);
		expect(
			await app.openGitHub(loc({ dir: 'nothing-here' }), { report: (x) => seen.push(x) }),
		).toBe(false);
		expect(seen).toEqual([
			{ kind: 'failed', error: expect.objectContaining({ kind: 'not-found' }) },
		]);
	});
});

describe('Save to GitHub…', () => {
	it('is for a plan only in this browser: not for one already on GitHub', async () => {
		const { app, loc } = await setup();
		expect((await app.saveTo(loc({ dir: 'mine' }))).kind).toBe('synced');
		// It lives on GitHub now.
		const again = await app.saveTo(loc({ dir: 'other' }));
		expect(again).toMatchObject({ kind: 'failed', error: { kind: 'unsupported' } });
	});

	it('does not write for an account that is signed out', async () => {
		const { r, app, loc } = await setup();
		r.gh.expireToken(TOKEN);
		await r.client.auth.signOut(loc().account);
		const head = r.gh.head('octo/plans');
		const o = await app.saveTo(loc({ dir: 'mine' }));
		expect(o).toEqual({ kind: 'needs-access', access: 'signed-out' });
		expect(r.gh.head('octo/plans')).toBe(head);
		expect(app.planLocation.kind).toBe('browser');
	});

	it('writes every file of a multi-file plan as one commit under the folder', async () => {
		const { r, app, loc } = await setup();
		const ws = app.workspace!;
		ws.addFile('lib/team.tji', 'resource r "R"\n');
		const before = r.gh.history('octo/plans').length;
		expect((await app.saveTo(loc({ dir: 'deep/mine' }))).kind).toBe('synced');
		expect(r.gh.history('octo/plans')).toHaveLength(before + 1);
		expect(Object.keys(r.gh.files('octo/plans', { dir: 'deep/mine' })).sort()).toEqual([
			'lib/team.tji',
			'plan.tjp',
		]);
		expect(r.gh.text('octo/plans', 'one/plan.tjp')).toBe(PLAN);
	});

	it('refuses paths that differ only by case, saying so, and writes nothing', async () => {
		const { r, app, loc } = await setup();
		expect(await app.openSample('cases')).toBe(true);
		const head = r.gh.head('octo/plans');
		expect(await app.saveTo(loc({ dir: 'mine' }))).toEqual({ kind: 'cancelled' });
		expect(r.gh.head('octo/plans')).toBe(head);
		expect(app.planLocation.kind).toBe('browser');
	});

	it('keeps the plan here when the write fails, and says so as a failure', async () => {
		const { r, app, loc } = await setup();
		r.gh.tokens.get(TOKEN)!.contents = 'read';
		const o = await app.saveTo(loc({ dir: 'mine' }));
		expect(o).toMatchObject({ kind: 'failed', error: { kind: 'permission' } });
		expect(app.planLocation.kind).toBe('browser');
	});
});
