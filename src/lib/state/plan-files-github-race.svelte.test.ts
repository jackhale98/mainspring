// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// Save to GitHub… never overwrites, whatever another device does while it runs (plan-files-github.ts;
// phase-4.md 7.3; T15 review B1 and L3): the folder is checked at the commit the write is based on, the
// write only creates, and a branch that moved is looked at again; a folder that differs from one that has
// plan files only by case is refused like it.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { githubClient } from '../storage/github/github-shared';
import { githubRig } from '../storage/testing/github-rig';
import { FakeEngineClient } from '../workspace/testing/fake-engine-client';
import { browser, disposeOpened, ready } from './plan-files-testing';

afterEach(() => disposeOpened());

const PLAN = 'project p "P" 2027-01-04 +1m\n';

async function setup(
	wrap?: (
		r: ReturnType<typeof githubRig>,
	) => Partial<ReturnType<typeof githubRig>['client']['provider']>,
) {
	const r = githubRig();
	r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'one/plan.tjp': PLAN } });
	const client = wrap ? { ...r.client, provider: { ...r.client.provider, ...wrap(r) } } : r.client;
	githubClient(client as typeof r.client);
	const account = await r.signIn();
	const app = await ready(browser(undefined, { client: () => new FakeEngineClient() }).tab());
	await app.openNewPlan({ name: 'Mine', start: '2027-01-04', timezone: null });
	return { r, app, loc: (dir: string) => r.loc(account, { dir }) };
}

describe('another device fills the folder while Save runs', () => {
	it('between the check and the head: the plan file is not overwritten, and the save finds it', async () => {
		let pushed = false;
		const { r, app, loc } = await setup((rig) => {
			const orig = rig.client.provider;
			return {
				async planNames(l, signal, at) {
					const names = await orig.planNames(l, signal, at);
					if (!pushed) {
						pushed = true;
						rig.gh.commit('octo/plans', { files: { 'mine/plan.tjp': 'THEIRS\n' } });
					}
					return names;
				},
			};
		});
		const o = await app.saveTo(loc('mine'));
		expect(r.gh.text('octo/plans', 'mine/plan.tjp')).toBe('THEIRS\n');
		expect(o).toEqual({ kind: 'exists', files: ['plan.tjp'] });
		expect(app.planLocation.kind).toBe('browser');
	});

	it('between the check and the write: the write is `moved`, the retry checks again and refuses', async () => {
		let pushed = false;
		const { r, app, loc } = await setup((rig) => {
			const orig = rig.client.provider;
			return {
				async write(l, req, signal) {
					if (!pushed) {
						pushed = true;
						rig.gh.commit('octo/plans', { files: { 'mine/plan.tjp': 'THEIRS\n' } });
					}
					return orig.write(l, req, signal);
				},
			};
		});
		const o = await app.saveTo(loc('mine'));
		expect(o).toEqual({ kind: 'exists', files: ['plan.tjp'] });
		expect(r.gh.text('octo/plans', 'mine/plan.tjp')).toBe('THEIRS\n');
	});

	it('another folder filled meanwhile does not stop the save, which lands on the new head', async () => {
		let pushed = false;
		const { r, app, loc } = await setup((rig) => {
			const orig = rig.client.provider;
			return {
				async write(l, req, signal) {
					if (!pushed) {
						pushed = true;
						rig.gh.commit('octo/plans', { files: { 'elsewhere/x.txt': 'x\n' } });
					}
					return orig.write(l, req, signal);
				},
			};
		});
		expect((await app.saveTo(loc('mine'))).kind).toBe('synced');
		expect(r.gh.text('octo/plans', 'elsewhere/x.txt')).toBe('x\n');
		expect(r.gh.text('octo/plans', 'mine/plan.tjp')).toMatch(/Mine/);
	});
});

describe('a folder that differs only by case', () => {
	it('is refused, naming the plan file that is there, and nothing is written', async () => {
		const { r, app, loc } = await setup();
		const head = r.gh.head('octo/plans');
		expect(await app.saveTo(loc('One'))).toEqual({ kind: 'exists', files: ['one/plan.tjp'] });
		expect(r.gh.head('octo/plans')).toBe(head);
	});
});
