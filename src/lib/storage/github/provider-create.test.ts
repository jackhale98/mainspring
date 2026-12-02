// SPDX-License-Identifier: GPL-2.0-or-later
// A write that only creates (types.ts `WriteRequest.createOnly`; T15 review B1) and the check that
// belongs to it (provider.ts `planNames` at a commit): "Save to GitHub…" never overwrites a plan file.
// - `createOnly` refuses a write when a written path is in the base's tree, whatever moved meanwhile;
// - `planNames(loc, signal, at)` answers for one commit, so the check and the write share a base;
// - a folder that differs from an existing one only by case (`Plans/` beside `plans/`) has that
//   folder's plan files, since the two collide on a case-insensitive checkout (L3).
import { describe, expect, it } from 'vitest';
import { bytes, githubRig, text } from '../testing/github-rig';

const PLAN = 'project p "P" 2027-01-04 +1m\n';

async function seeded(files: Record<string, string> = { 'one/plan.tjp': PLAN }) {
	const r = githubRig();
	r.gh.seedRepo({ owner: 'octo', name: 'plans', files });
	const account = await r.signIn();
	return { ...r, account, base: () => r.gh.head('octo/plans') ?? '' };
}

describe('createOnly', () => {
	it('refuses to replace a file the base has, and writes nothing', async () => {
		const r = await seeded({ 'mine/plan.tjp': 'THEIRS\n' });
		const head = r.base();
		const w = await r.client.provider.write(r.loc(r.account, { dir: 'mine' }), {
			base: head,
			files: new Map([['plan.tjp', bytes(PLAN)]]),
			message: 'Add plan',
			createOnly: true,
		});
		expect(w).toMatchObject({ status: 'failed', error: { kind: 'server' } });
		expect(r.gh.head('octo/plans')).toBe(head);
		expect(r.gh.text('octo/plans', 'mine/plan.tjp')).toBe('THEIRS\n');
		expect(r.gh.requestsOf('createCommit')).toHaveLength(0);
	});

	it('writes new files, and replaces files when it is not asked to only create', async () => {
		const r = await seeded({ 'mine/plan.tjp': 'THEIRS\n' });
		const loc = r.loc(r.account, { dir: 'mine' });
		const add = await r.client.provider.write(loc, {
			base: r.base(),
			files: new Map([['other.tjp', bytes(PLAN)]]),
			message: 'Add plan',
			createOnly: true,
		});
		expect(add.status).toBe('written');
		const over = await r.client.provider.write(loc, {
			base: r.base(),
			files: new Map([['plan.tjp', bytes(PLAN)]]),
			message: 'Change',
		});
		expect(over.status).toBe('written');
		expect(text(bytes(r.gh.text('octo/plans', 'mine/plan.tjp') ?? ''))).toBe(PLAN);
	});

	it('a branch that moved past the checked base is `moved`, never a fast-forward over theirs', async () => {
		const r = await seeded();
		const checked = r.base();
		r.gh.commit('octo/plans', { files: { 'mine/plan.tjp': 'THEIRS\n' } });
		const w = await r.client.provider.write(r.loc(r.account, { dir: 'mine' }), {
			base: checked,
			files: new Map([['plan.tjp', bytes(PLAN)]]),
			message: 'Add plan',
			createOnly: true,
		});
		expect(w.status).toBe('moved');
		expect(r.gh.text('octo/plans', 'mine/plan.tjp')).toBe('THEIRS\n');
	});
});

describe('planNames at a commit', () => {
	it('answers for the commit asked about, not for the head', async () => {
		const r = await seeded();
		const before = r.base();
		r.gh.commit('octo/plans', { files: { 'mine/plan.tjp': 'THEIRS\n' } });
		const loc = r.loc(r.account, { dir: 'mine' });
		expect(await r.client.provider.planNames(loc, undefined, before)).toEqual([]);
		expect(await r.client.provider.planNames(loc)).toEqual(['plan.tjp']);
	});

	it('takes the plan files of a folder that differs only by case, and of its parents', async () => {
		const r = await seeded({ 'plans/plan.tjp': PLAN, 'Docs/a/b.tji': 'x\n' });
		const names = (dir: string) => r.client.provider.planNames(r.loc(r.account, { dir }));
		expect(await names('Plans')).toEqual(['plans/plan.tjp']);
		expect(await names('PLANS/sub')).toEqual([]);
		expect(await names('plans')).toEqual(['plan.tjp']);
		expect(await names('docs/A')).toEqual(['Docs/a/b.tji']);
		expect(await names('docs')).toEqual(['Docs/a/b.tji']);
		expect(await names('elsewhere')).toEqual([]);
	});
});
