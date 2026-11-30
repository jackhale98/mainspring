// SPDX-License-Identifier: GPL-2.0-or-later
// The GitHub provider's write (provider.ts; types.ts `WriteRequest`, `WriteResult`; phase-4.md
// 7.3, 8.1 #4 #5, 18.10) on the fake GitHub, whose git hashing is git's: one commit whose tree
// differs from the base's only in the written paths, unchanged bytes never uploaded, modes kept,
// never forced, never deleting; a race on one branch (one wins, the other is `moved` with the head
// and its own orphan commit); queued commits chained through `moved.commit` under a merge commit.
import { describe, expect, it } from 'vitest';
import type { FakeGitHub } from '../../../../tests/fakes/github';
import { bytes, githubRig, pushModes, text } from '../testing/github-rig';
import { PLAN_LIMITS, type GitHubLocation, type WriteResult } from '../types';

const PLAN = {
	'plans/x/plan.tjp': 'project p "P" 2026-01-05 +1m\ninclude "parts/people.tji"\n',
	'plans/x/parts/people.tji': 'resource r "R"\n',
	'plans/x/parts/tasks.tji': 'task t "T"\n',
	'plans/x/README.md': 'kept\n',
	'top.txt': 'kept too\n',
};

async function seeded() {
	const r = githubRig();
	r.gh.seedRepo({ owner: 'octo', name: 'plans', files: PLAN });
	const account = await r.signIn();
	const loc = r.loc(account, { dir: 'plans/x' });
	const base = r.gh.head('octo/plans') ?? '';
	r.gh.clearRequests();
	return { ...r, account, loc, base };
}

/** Every file of a commit's tree, by repository path: its mode and blob id. */
function tree(gh: FakeGitHub, commit: string): Map<string, { mode: string; sha: string }> {
	const repo = gh.repo('octo/plans');
	return repo.flatten(repo.commit(commit)?.tree ?? '');
}

/** The paths whose entry differs between two commits' trees (added, changed or removed). */
function changedPaths(gh: FakeGitHub, a: string, b: string): string[] {
	const x = tree(gh, a);
	const y = tree(gh, b);
	const paths = new Set([...x.keys(), ...y.keys()]);
	return [...paths].filter((p) => JSON.stringify(x.get(p)) !== JSON.stringify(y.get(p))).sort();
}

const files = (o: Record<string, string | Uint8Array>) =>
	new Map(Object.entries(o).map(([p, v]) => [p, typeof v === 'string' ? bytes(v) : v]));

function written(r: WriteResult): string {
	if (r.status !== 'written') throw new Error(`not written: ${JSON.stringify(r)}`);
	return r.revision;
}

describe('a commit (7.3)', () => {
	it('uploads only what changed; the tree differs from the base only there', async () => {
		const { gh, client, loc, base } = await seeded();
		const r = await client.provider.write(loc, {
			base,
			files: files({
				'plan.tjp': `${PLAN['plans/x/plan.tjp']}task more "More"\n`,
				'parts/people.tji': PLAN['plans/x/parts/people.tji'], // unchanged bytes
				'parts/new/added.tji': 'task added "Added"\n',
			}),
			message: 'Plan: 2 tasks added\n\nBody.',
		});
		const c = written(r);
		expect(gh.head('octo/plans')).toBe(c);
		expect(gh.requestsOf('createBlob')).toHaveLength(2);
		expect(changedPaths(gh, base, c)).toEqual(['plans/x/parts/new/added.tji', 'plans/x/plan.tjp']);
		expect(tree(gh, c).get('plans/x/parts/new/added.tji')?.mode).toBe('100644');
		const commit = gh.repo('octo/plans').commit(c);
		expect(commit?.parents).toEqual([base]);
		expect(commit?.message).toBe('Plan: 2 tasks added\n\nBody.');
		expect(gh.text('octo/plans', 'plans/x/parts/new/added.tji')).toBe('task added "Added"\n');
		expect(gh.text('octo/plans', 'plans/x/README.md')).toBe('kept\n');
		// Never forced, never a deletion.
		for (const u of gh.requestsOf('updateRef')) expect(u.body).toEqual({ sha: c, force: false });
		for (const t of gh.requestsOf('createTree')) {
			const body = t.body as { base_tree: string; tree: { sha: unknown; type: string }[] };
			expect(body.base_tree).toBe(gh.repo('octo/plans').commit(base)?.tree);
			for (const e of body.tree) expect(typeof e.sha === 'string' && e.type === 'blob').toBe(true);
		}
		// The next head and read see the commit.
		expect(await client.provider.head(loc)).toBe(c);
		expect(text((await client.provider.read(loc)).files.get('plan.tjp'))).toContain('task more');
	});

	it('keeps a file’s mode', async () => {
		const { gh, client, loc } = await seeded();
		await pushModes(gh, [{ path: 'plans/x/run.tji', mode: '100755', data: 'task u "U"\n' }]);
		const base = gh.head('octo/plans') ?? '';
		const c = written(
			await client.provider.write(loc, {
				base,
				files: files({ 'run.tji': 'task v "V"\n' }),
				message: 'm',
			}),
		);
		expect(tree(gh, c).get('plans/x/run.tji')?.mode).toBe('100755');
		expect(changedPaths(gh, base, c)).toEqual(['plans/x/run.tji']);
	});

	it('makes no commit when nothing changed: written at the base', async () => {
		const { gh, client, loc, base } = await seeded();
		expect(await client.provider.write(loc, { base, files: new Map(), message: 'm' })).toEqual({
			status: 'written',
			revision: base,
		});
		expect(gh.requests).toHaveLength(0);
		expect(
			await client.provider.write(loc, {
				base,
				files: files({ 'plan.tjp': PLAN['plans/x/plan.tjp'] }),
				message: 'm',
			}),
		).toEqual({ status: 'written', revision: base });
		for (const e of ['createBlob', 'createTree', 'createCommit', 'updateRef'] as const) {
			expect(gh.requestsOf(e), e).toHaveLength(0);
		}
	});

	it('a merge commit with no file of its own has the base’s tree and both parents', async () => {
		const { gh, client, loc, base } = await seeded();
		const side = gh.commit('octo/plans', {
			files: { 'plans/x/plan.tjp': 'side\n' },
			branch: 'side',
		});
		const c = written(
			await client.provider.write(loc, {
				base,
				files: new Map(),
				message: 'Merge',
				parents: [side, base],
			}),
		);
		expect(gh.repo('octo/plans').commit(c)?.parents).toEqual([side, base]);
		expect(changedPaths(gh, base, c)).toEqual([]);
	});

	it('creates a folder that is not there yet (Save to GitHub…)', async () => {
		const { gh, client, loc, base } = await seeded();
		const target: GitHubLocation = { ...loc, dir: 'new/plan' };
		expect(await client.provider.planNames(target)).toEqual([]);
		const c = written(
			await client.provider.write(target, {
				base,
				files: files({ 'plan.tjp': 'project\n', 'parts/a.tji': 'a\n' }),
				message: 'Add plan',
			}),
		);
		expect(changedPaths(gh, base, c)).toEqual(['new/plan/parts/a.tji', 'new/plan/plan.tjp']);
		expect([...(await client.provider.read(target)).files.keys()]).toEqual([
			'parts/a.tji',
			'plan.tjp',
		]);
	});

	it('refuses, before any request, a write without a message, with a path that is not a plan file, or no commit as base', async () => {
		const { gh, client, loc, base } = await seeded();
		const bad: Parameters<typeof client.provider.write>[1][] = [
			{ base, files: files({ 'plan.tjp': 'x' }), message: null },
			{ base, files: files({ 'plan.tjp': 'x' }), message: '  ' },
			{ base, files: files({ 'notes.txt': 'x' }), message: 'm' },
			{ base, files: files({ 'PLAN.TJP': 'x' }), message: 'm' },
			{ base, files: files({ '../up.tji': 'x' }), message: 'm' },
			{ base, files: files({ 'a//b.tji': 'x' }), message: 'm' },
			{ base: 'main', files: files({ 'plan.tjp': 'x' }), message: 'm' },
			{ base, files: new Map(), message: 'm', parents: [] },
			{ base, files: new Map(), message: 'm', parents: ['nope'] },
		];
		for (const req of bad) {
			expect((await client.provider.write(loc, req)).status, JSON.stringify(req.message)).toBe(
				'failed',
			);
		}
		expect(gh.requests).toHaveLength(0);
	});

	it('is too-large when the plan would pass a limit, before uploading', async () => {
		const { gh, client, loc, base } = await seeded();
		expect(
			await client.provider.write(loc, {
				base,
				files: files({ 'big.tji': new Uint8Array(PLAN_LIMITS.fileBytes + 1) }),
				message: 'm',
			}),
		).toMatchObject({ status: 'failed', error: { kind: 'too-large' } });
		expect(gh.requestsOf('createBlob')).toHaveLength(0);
	});

	it('refuses to write a file where the base has a folder of that name', async () => {
		const { gh, client, loc } = await seeded();
		gh.commit('octo/plans', { files: { 'plans/x/odd.tji/inner.tji': 'x\n' } });
		const base = gh.head('octo/plans') ?? '';
		expect(
			await client.provider.write(loc, { base, files: files({ 'odd.tji': 'y' }), message: 'm' }),
		).toMatchObject({ status: 'failed', error: { kind: 'server' } });
	});

	it('refuses up front a path whose folder is a file at the base (review item 5)', async () => {
		const { gh, client, loc } = await seeded();
		gh.commit('octo/plans', { files: { 'plans/x/notes': 'a file, not a folder\n' } });
		const base = gh.head('octo/plans') ?? '';
		gh.clearRequests();
		expect(
			await client.provider.write(loc, {
				base,
				files: files({ 'plan.tjp': 'x\n', 'notes/deep/inner.tji': 'y\n' }),
				message: 'm',
			}),
		).toEqual({
			status: 'failed',
			error: {
				kind: 'server',
				retryAfterMs: null,
				detail: 'github: a folder of a written path is a file',
			},
		});
		expect(gh.requestsOf('createBlob')).toHaveLength(0);
		expect(gh.head('octo/plans')).toBe(base);
	});

	it('refuses up front a location whose folder is a file (review item 5)', async () => {
		const { gh, client, loc, base } = await seeded();
		const target: GitHubLocation = { ...loc, dir: 'plans/x/README.md' };
		const out = await client.provider.write(target, {
			base,
			files: files({ 'plan.tjp': 'x\n' }),
			message: 'm',
		});
		expect(out).toEqual({
			status: 'failed',
			error: { kind: 'not-found', retryAfterMs: null, detail: 'github: the folder is a file' },
		});
		expect(gh.requestsOf('createBlob')).toHaveLength(0);
		await expect(client.provider.read(target)).rejects.toMatchObject({
			error: { kind: 'not-found', detail: 'github: the folder is a file' },
		});
		await expect(
			client.provider.read({ ...loc, dir: 'plans/x/README.md/deeper' }),
		).rejects.toMatchObject({
			error: { detail: 'github: the folder is a file' },
		});
	});
});

describe('someone else wrote first (8.1 #4)', () => {
	it('is moved, with the head and the commit made on the base, which no branch has', async () => {
		const { gh, client, loc, base } = await seeded();
		const theirs = gh.commit('octo/plans', { files: { 'plans/x/parts/tasks.tji': 'theirs\n' } });
		const r = await client.provider.write(loc, {
			base,
			files: files({ 'plan.tjp': 'mine\n' }),
			message: 'mine',
		});
		expect(r).toMatchObject({ status: 'moved', head: theirs });
		if (r.status !== 'moved' || r.commit === null) throw new Error('no commit');
		expect(gh.head('octo/plans')).toBe(theirs);
		expect(gh.repo('octo/plans').commit(r.commit)?.parents).toEqual([base]);
		expect(changedPaths(gh, base, r.commit)).toEqual(['plans/x/plan.tjp']);
		expect(gh.history('octo/plans')).not.toContain(r.commit);
	});

	it('two writers on one branch: one wins, the other gets moved with the head and its orphan', async () => {
		const { gh, client, loc, base } = await seeded();
		const a = client.provider;
		const b = createSecondDevice(gh);
		const bLoc = { ...loc, account: await b.signIn() };
		// Writer A gets to the branch update first, but is held there until B has written.
		const hold = gh.hold({ endpoint: 'updateRef' });
		const pa = a.write(loc, { base, files: files({ 'plan.tjp': 'A\n' }), message: 'A' });
		await hold.arrived;
		const rb = await b.client.provider.write(bLoc, {
			base,
			files: files({ 'parts/tasks.tji': 'B\n' }),
			message: 'B',
		});
		hold.release();
		const ra = await pa;
		const won = written(rb);
		expect(ra).toMatchObject({ status: 'moved', head: won });
		if (ra.status !== 'moved' || ra.commit === null) throw new Error('no commit');
		expect(gh.head('octo/plans')).toBe(won);
		expect(gh.repo('octo/plans').commit(ra.commit)?.parents).toEqual([base]);
		expect(gh.text('octo/plans', 'plans/x/parts/tasks.tji')).toBe('B\n');

		// Unordered: whoever's update lands first wins; the other is moved onto it.
		const c = await seeded();
		const d = createSecondDevice(c.gh);
		const dLoc = { ...c.loc, account: await d.signIn() };
		const [r1, r2] = await Promise.all([
			c.client.provider.write(c.loc, {
				base: c.base,
				files: files({ 'plan.tjp': '1\n' }),
				message: '1',
			}),
			d.client.provider.write(dLoc, {
				base: c.base,
				files: files({ 'plan.tjp': '2\n' }),
				message: '2',
			}),
		]);
		const results = [r1, r2].map((x) => x.status).sort();
		expect(results).toEqual(['moved', 'written']);
		const win = [r1, r2].find((x) => x.status === 'written');
		const lose = [r1, r2].find((x) => x.status === 'moved');
		expect(lose).toMatchObject({ head: win?.status === 'written' ? win.revision : '' });
		expect(c.gh.head('octo/plans')).toBe(win?.status === 'written' ? win.revision : '');
	});

	it('a base GitHub no longer has is moved, with no commit', async () => {
		const { gh, client, loc } = await seeded();
		expect(
			await client.provider.write(loc, {
				base: 'f'.repeat(40),
				files: files({ 'plan.tjp': 'x' }),
				message: 'm',
			}),
		).toEqual({ status: 'moved', head: gh.head('octo/plans'), commit: null });
	});

	it('a 422 while the branch is still at the base is server; a branch gone is not-found', async () => {
		const { gh, client, loc, base } = await seeded();
		gh.failNext({ endpoint: 'updateRef', status: 422 });
		expect(
			await client.provider.write(loc, { base, files: files({ 'plan.tjp': 'x' }), message: 'm' }),
		).toMatchObject({
			status: 'failed',
			error: { kind: 'server', detail: 'github: updateRef 422' },
		});
		gh.repo('octo/plans').refs.delete('refs/heads/main');
		expect(
			await client.provider.write(loc, { base, files: files({ 'plan.tjp': 'y' }), message: 'm' }),
		).toMatchObject({
			status: 'failed',
			error: { kind: 'not-found' },
		});
	});
});

describe('queued commits chain through moved.commit (18.10)', () => {
	it('each queued commit on the one before it, then a merge commit with the remote head', async () => {
		const { gh, client, loc, base } = await seeded();
		const theirs = gh.commit('octo/plans', { files: { 'plans/x/parts/tasks.tji': 'theirs\n' } });
		const one = files({ 'plan.tjp': 'one\n' });
		const two = files({ 'parts/people.tji': 'two\n' });

		const r1 = await client.provider.write(loc, { base, files: one, message: 'one' });
		if (r1.status !== 'moved' || r1.commit === null) throw new Error(JSON.stringify(r1));
		expect(r1.head).toBe(theirs);
		const r2 = await client.provider.write(loc, {
			base: r1.commit,
			files: two,
			message: 'two',
			parents: [r1.commit],
		});
		if (r2.status !== 'moved' || r2.commit === null) throw new Error(JSON.stringify(r2));
		expect(gh.repo('octo/plans').commit(r2.commit)?.parents).toEqual([r1.commit]);
		expect(changedPaths(gh, r1.commit, r2.commit)).toEqual(['plans/x/parts/people.tji']);

		// The merge: theirs' head plus the queue's changes, both parents, the local line first.
		const merged = new Map([...one, ...two]);
		const m = written(
			await client.provider.write(loc, {
				base: theirs,
				files: merged,
				message: 'Merge',
				parents: [r2.commit, theirs],
			}),
		);
		const repo = gh.repo('octo/plans');
		expect(repo.commit(m)?.parents).toEqual([r2.commit, theirs]);
		expect(gh.history('octo/plans')).toEqual([m, r2.commit, r1.commit, base]);
		expect(repo.isAncestor(theirs, m)).toBe(true);
		expect(changedPaths(gh, theirs, m)).toEqual(['plans/x/parts/people.tji', 'plans/x/plan.tjp']);
		expect(gh.text('octo/plans', 'plans/x/parts/tasks.tji')).toBe('theirs\n');
		expect(gh.text('octo/plans', 'plans/x/plan.tjp')).toBe('one\n');
		expect(gh.text('octo/plans', 'plans/x/parts/people.tji')).toBe('two\n');
	});
});

/** A second device: its own client and credential store, on the same fake GitHub. */
function createSecondDevice(gh: FakeGitHub) {
	const { client } = githubRig({ gh });
	return {
		client,
		async signIn() {
			gh.addToken('SECRET-second-device', { login: 'octo' });
			const s = await client.auth.signInWithToken('SECRET-second-device', { keep: 'device' });
			if (s.status !== 'signed-in') throw new Error(JSON.stringify(s));
			return s.account.account;
		},
	};
}

describe('a write that landed already (T7 review H2)', () => {
	it('is written at the head when the head is this tree on these parents, never a second commit', async () => {
		const { gh, client, loc, base } = await seeded();
		const next = `${PLAN['plans/x/plan.tjp']}task more "More"\n`;
		// An earlier attempt landed, and its answer was lost: the branch holds this tree on the base.
		const landed = gh.commit('octo/plans', { files: { 'plans/x/plan.tjp': next }, author: 'octo' });
		const r = await client.provider.write(loc, {
			base,
			files: files({ 'plan.tjp': next }),
			message: 'again',
		});
		expect(r).toEqual({ status: 'written', revision: landed });
		expect(gh.head('octo/plans')).toBe(landed);
		// Another change there is still moved.
		const other = await client.provider.write(loc, {
			base,
			files: files({ 'plan.tjp': `${next}task two "Two"\n` }),
			message: 'other',
		});
		expect(other).toMatchObject({ status: 'moved', head: landed });
	});
});
