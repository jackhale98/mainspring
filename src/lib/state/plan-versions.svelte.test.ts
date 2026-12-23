// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// Branches and past versions of a plan on GitHub as the app does them (plan-versions.ts; phase-4.md 44,
// T42), on the fake GitHub: another branch opens as another kept plan and the first keeps what was not
// committed; a new branch starts at the plan's base, takes what is not committed along and leaves the old
// branch as its last commit; a past version opens read only over its plan, and comes back as one undo step.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleOutcome } from '../../engine/client';
import type { ScheduleRequest } from '../../engine/protocol';
import { storageError, StorageFailure } from '../storage/types';
import { githubClient } from '../storage/github/github-shared';
import { githubRig } from '../storage/testing/github-rig';
import { FakeEngineClient } from '../workspace/testing/fake-engine-client';
import { versionStrings } from '../strings-versions';
import type { AppState } from './app.svelte';
import { browser, disposeOpened, ready } from './plan-files-testing';
import { PlanKeeper } from './plan-keeper';
import { branchProblem, versionChanges } from './plan-versions';

afterEach(() => disposeOpened());

/** An engine that answers every run at once, ok. */
class AutoEngine extends FakeEngineClient {
	override schedule(request: ScheduleRequest): Promise<ScheduleOutcome> {
		const p = super.schedule(request);
		queueMicrotask(() => this.done(request.revision));
		return p;
	}
}

const PLAN = 'project p "P" 2027-01-04 +1m\ninclude "a.tji"\n';
const REPO = 'octo/plans';

async function setup() {
	const r = githubRig();
	githubClient(r.client);
	r.gh.seedRepo({
		owner: 'octo',
		name: 'plans',
		files: { 'demo/plan.tjp': PLAN, 'demo/a.tji': '# one\n' },
	});
	const account = await r.signIn();
	const loc = r.loc(account, { dir: 'demo' });
	const b = browser(undefined, { client: () => new AutoEngine() });
	const app = await ready(b.tab());
	expect(await app.openGitHub(loc)).toBe(true);
	await settled(app);
	return { r, b, app, loc };
}

/** The open plan's controller is here and has nothing under way. */
async function settled(app: AppState): Promise<void> {
	await vi.waitFor(() => {
		expect(app.sync?.location.kind).toBe('github');
		expect(['saved', 'changes']).toContain(app.sync?.status.kind);
	});
}

function type(app: AppState, file: string, insert: string): void {
	const ws = app.workspace!;
	ws.commit(file, ws.state(file).update({ changes: { from: 0, insert } }), 'typing');
}
const text = (app: AppState, file: string) => app.workspace?.texts()[file];
const branchOf = (app: AppState) =>
	app.planLocation.kind === 'github' ? app.planLocation.branch : null;

describe('another branch', () => {
	it('opens as its own plan, and each keeps what was not committed', async () => {
		const { r, b, app } = await setup();
		r.gh.branch(REPO, 'later');
		r.gh.commit(REPO, { branch: 'later', files: { 'demo/a.tji': '# later\n' } });
		const waiting = async () => [...(await app.versions((m, h) => m.uncommitted(h)))];
		expect(await waiting()).toEqual([]);
		type(app, 'a.tji', '# mine\n');
		expect(await waiting()).toEqual(['main']);
		expect(await app.versions((m, h) => m.switchBranch(h, 'later'))).toEqual({ kind: 'done' });
		expect(await waiting()).toEqual(['main']);
		expect([branchOf(app), text(app, 'a.tji')]).toEqual(['later', '# later\n']);
		expect(b.confirm).not.toHaveBeenCalled();
		await settled(app);
		expect(await app.versions((m, h) => m.switchBranch(h, 'main'))).toEqual({ kind: 'done' });
		expect([branchOf(app), text(app, 'a.tji')]).toEqual(['main', '# mine\n# one\n']);
		await vi.waitFor(() => expect(app.sync?.status.kind).toBe('changes'));
	});

	it('says that a branch has no plan in this folder, and stays', async () => {
		const { r, app } = await setup();
		r.gh.commit(REPO, { branch: 'bare', files: { 'readme.md': 'x' } });
		expect(await app.versions((m, h) => m.switchBranch(h, 'bare'))).toEqual({ kind: 'no-plan' });
		expect(branchOf(app)).toBe('main');
	});

	it('lists the open branch first, and says which is the default', async () => {
		const { r, app } = await setup();
		r.gh.branch(REPO, 'a');
		r.gh.branch(REPO, 'z');
		await app.versions((m, h) => m.switchBranch(h, 'z'));
		const l = await app.versions((m, h) => m.branches(h));
		expect([l.current, l.items.map((x) => x.name), await l.main]).toEqual([
			'z',
			['z', 'a', 'main'],
			'main',
		]);
	});
});

describe('a new branch', () => {
	it('starts at the plan’s base and takes what is not committed, with its undo; the old one is as committed', async () => {
		const { r, app } = await setup();
		const base = r.gh.head(REPO);
		type(app, 'a.tji', '# mine\n');
		// The branch moved on GitHub since: the new one still starts where this plan is based.
		r.gh.commit(REPO, { files: { 'other.txt': 'x' } });
		expect(await app.versions((m, h) => m.newBranch(h, 'try/it'))).toEqual({ kind: 'done' });
		expect(r.gh.head(REPO, 'try/it')).toBe(base);
		expect([branchOf(app), text(app, 'a.tji')]).toEqual(['try/it', '# mine\n# one\n']);
		await settled(app);
		expect(app.sync?.status).toMatchObject({ kind: 'changes', files: 1 });
		app.history.undo();
		expect(text(app, 'a.tji')).toBe('# one\n');
		app.history.redo();
		expect(await app.versions((m, h) => m.switchBranch(h, 'main'))).toEqual({ kind: 'done' });
		expect(text(app, 'a.tji')).toBe('# one\n');
		await vi.waitFor(() => expect(app.sync?.status.kind).toBe('saved'));
	});

	it('refuses a taken name, on GitHub or kept here, and changes nothing', async () => {
		const { r, app } = await setup();
		r.gh.branch(REPO, 'taken');
		expect(await app.versions((m, h) => m.newBranch(h, 'taken'))).toEqual({ kind: 'exists' });
		expect(branchOf(app)).toBe('main');
		expect([branchProblem('', 'main'), branchProblem('main', 'main')]).toEqual(['empty', 'exists']);
		expect([branchProblem('a b', 'main'), branchProblem('a/b', 'main')]).toEqual(['name', null]);
	});

	it('says that GitHub refused, and stays', async () => {
		const { r, app } = await setup();
		r.gh.failNext({ endpoint: 'createRef', status: 403 });
		expect(await app.versions((m, h) => m.newBranch(h, 'x'))).toMatchObject({
			kind: 'failed',
			error: { kind: 'permission' },
		});
		expect(branchOf(app)).toBe('main');
		await settled(app);
	});
});

describe('a new branch when something is in the way (review of T42)', () => {
	it('another tab takes the plan while GitHub makes the branch: nothing moved, no second copy', async () => {
		const { r, b, app } = await setup();
		type(app, 'a.tji', '# mine\n');
		await app.flush();
		const id = app.storedId!;
		const other = await ready(b.tab());
		await other.openStored(id);
		expect(other.readOnly).toBe(true);
		const release = r.gh.hold({ endpoint: 'createRef' });
		const made = app.versions((m, h) => m.newBranch(h, 'x'));
		await release.arrived;
		await other.openStored(id, { steal: true });
		await vi.waitFor(() => expect(app.readOnly).toBe(true));
		release.release();
		expect(await made).toMatchObject({ kind: 'failed', error: { kind: 'not-owner' } });
		expect((await b.store.plans()).map((p) => p.id)).toEqual([id]);
		expect([branchOf(other), text(other, 'a.tji')]).toEqual(['main', '# mine\n# one\n']);
	});

	it('goes on when asked again after the store refused, with the branch already on GitHub', async () => {
		const { app } = await setup();
		type(app, 'a.tji', '# mine\n');
		await settled(app);
		const real = PlanKeeper.prototype.create;
		const spy = vi
			.spyOn(PlanKeeper.prototype, 'create')
			.mockRejectedValueOnce(new StorageFailure(storageError('quota', 'test')));
		expect(await app.versions((m, h) => m.newBranch(h, 'x'))).toMatchObject({
			kind: 'failed',
			error: { kind: 'quota' },
		});
		spy.mockRestore();
		expect(PlanKeeper.prototype.create).toBe(real);
		expect(await app.versions((m, h) => m.newBranch(h, 'x'))).toEqual({ kind: 'done' });
		expect([branchOf(app), text(app, 'a.tji')]).toEqual(['x', '# mine\n# one\n']);
	});

	it('is made after a merge that left nothing to commit', async () => {
		const { r, app } = await setup();
		type(app, 'a.tji', '# same\n');
		r.gh.commit(REPO, { files: { 'demo/a.tji': '# same\n# one\n', 'demo/b.tji': '# b\n' } });
		await app.sync!.sync();
		await vi.waitFor(() => expect(app.sync?.status.kind).toBe('saved'));
		expect(await app.versions((m, h) => m.newBranch(h, 'x'))).toEqual({ kind: 'done' });
		expect(branchOf(app)).toBe('x');
	});

	it('names what cannot stand beside another branch', () => {
		expect(branchProblem('a', 'main', ['a/b'])).toBe('prefix');
		expect(branchProblem('a/b/c', 'main', ['a/b'])).toBe('prefix');
		expect(branchProblem('a/bc', 'main', ['a/b'])).toBeNull();
		expect(branchProblem('x', 'main', ['x'])).toBe('exists');
	});
});

describe('a slow read', () => {
	it('opens nothing over a plan that was opened meanwhile', async () => {
		const { r, app } = await setup();
		r.gh.branch(REPO, 'later');
		// Text this app has not read yet, so that opening it asks GitHub.
		r.gh.commit(REPO, { branch: 'later', files: { 'demo/a.tji': '# later\n' } });
		r.gh.commit(REPO, { files: { 'demo/a.tji': '# two\n' } });
		const page = await app.versions((m, h) => m.versions(h, 1, null));
		const id = app.storedId!;
		for (const f of [
			() => app.versions((m, h) => m.switchBranch(h, 'later')),
			() => app.versions((m, h) => m.openVersion(h, page.versions[0]!)),
		]) {
			await app.openStored(id);
			const release = r.gh.hold({ endpoint: 'blob' });
			const opening = f();
			await release.arrived;
			expect(await app.openNewPlan({ name: 'Two', start: '2027-01-04', timezone: null })).toBe(
				true,
			);
			const now = app.workspace;
			release.release();
			expect(await opening).toEqual({ kind: 'cancelled' });
			expect([app.workspace, app.past]).toEqual([now, null]);
		}
	});
});

describe('a past version', () => {
	async function twoVersions() {
		const s = await setup();
		s.r.gh.commit(REPO, {
			files: { 'demo/a.tji': '# two\n', 'demo/b.tji': '# new\n' },
			message: 'Second',
			author: 'ana',
		});
		await s.app.sync!.sync();
		expect(text(s.app, 'a.tji')).toBe('# two\n');
		const page = await s.app.versions((m, h) => m.versions(h, 1, null));
		expect(page.versions.map((v) => v.message)).toEqual(['Second', 'Initial commit']);
		return { ...s, second: page.versions[0]!, first: page.versions[1]! };
	}

	it('opens read only over the plan, which keeps its changes and opens again', async () => {
		const { app, first } = await twoVersions();
		type(app, 'a.tji', '# mine\n');
		const [id, key] = [app.storedId, app.planKey];
		expect(await app.versions((m, h) => m.openVersion(h, first))).toEqual({ kind: 'done' });
		expect(app.workspace?.texts()).toEqual({ 'plan.tjp': PLAN, 'a.tji': '# one\n' });
		expect([app.readOnly, app.edits, app.sync, app.planKey]).toEqual([true, null, null, key]);
		expect(app.past).toMatchObject({ of: id, only: null });
		expect(await app.versions((m, h) => m.backToPlan(h))).toBe(true);
		expect([app.past, app.readOnly, app.storedId]).toEqual([null, false, id]);
		expect(text(app, 'a.tji')).toBe('# mine\n# two\n');
	});

	it('comes back as one undo step; a file it lacks stays; nothing is written', async () => {
		const { r, app, first } = await twoVersions();
		const head = r.gh.head(REPO);
		await app.versions((m, h) => m.openVersion(h, first));
		expect(await app.versions((m, h) => m.bringBack(h))).toBe(true);
		expect(app.past).toBeNull();
		expect(app.workspace?.texts()).toEqual({
			'plan.tjp': PLAN,
			'a.tji': '# one\n',
			'b.tji': '# new\n',
		});
		await vi.waitFor(() => expect(app.sync?.status.kind).toBe('changes'));
		expect(r.gh.head(REPO)).toBe(head);
		app.history.undo();
		expect(text(app, 'a.tji')).toBe('# two\n');
	});

	it('leaves another plan of the folder alone, and a file nothing includes', async () => {
		const { r, app } = await setup();
		const other = (t: string) => ({ 'demo/other.tjp': `# ${t}\n`, 'demo/loose.tji': `# ${t}\n` });
		r.gh.commit(REPO, { files: other('OLD'), message: 'Other' });
		r.gh.commit(REPO, { files: { ...other('NEW'), 'demo/a.tji': '# two\n' }, message: 'Newer' });
		await app.sync!.sync();
		const page = await app.versions((m, h) => m.versions(h, 1, null));
		await app.versions((m, h) => m.openVersion(h, page.versions[1]!));
		expect(app.workspace?.texts()['other.tjp']).toBe('# OLD\n');
		expect(await app.versions((m, h) => m.bringBack(h))).toBe(true);
		expect(app.workspace?.texts()).toMatchObject({
			'a.tji': '# one\n',
			'other.tjp': '# NEW\n',
			'loose.tji': '# NEW\n',
		});
	});

	it('adds a file the plan no longer had, and says that Undo leaves it there', async () => {
		const r = githubRig();
		githubClient(r.client);
		const lone = PLAN.split('\n')[0] + '\n';
		r.gh.seedRepo({
			owner: 'octo',
			name: 'plans',
			files: { 'demo/plan.tjp': PLAN, 'demo/a.tji': '# one\n' },
		});
		r.gh.commit(REPO, { files: { 'demo/plan.tjp': lone, 'demo/a.tji': null }, message: 'Less' });
		const b = browser(undefined, { client: () => new AutoEngine() });
		const app = await ready(b.tab());
		await app.openGitHub(r.loc(await r.signIn(), { dir: 'demo' }));
		await settled(app);
		const page = await app.versions((m, h) => m.versions(h, 1, null));
		await app.versions((m, h) => m.openVersion(h, page.versions[1]!));
		const said: string[] = [];
		expect(await app.versions((m, h) => m.bringBack({ ...h, say: (t) => void said.push(t) }))).toBe(
			true,
		);
		expect(app.workspace?.texts()).toEqual({ 'plan.tjp': PLAN, 'a.tji': '# one\n' });
		expect(said).toEqual([versionStrings.brought('Initial commit', ['a.tji'])]);
	});

	it('finds its plan again when another tab moved it to a new branch', async () => {
		const { b, app, first } = await twoVersions();
		await app.versions((m, h) => m.openVersion(h, first));
		const of = app.past!.of;
		const other = await ready(b.tab());
		await other.openStored(of);
		await settled(other);
		expect(await other.versions((m, h) => m.newBranch(h, 'x'))).toEqual({ kind: 'done' });
		expect(await app.versions((m, h) => m.backToPlan(h))).toBe(true);
		expect([app.past, branchOf(app), text(app, 'a.tji')]).toEqual([null, 'main', '# two\n']);
	});

	it('ends a conflict that the text brought back no longer has: the next sync takes theirs', async () => {
		const { r, app } = await setup();
		const page = await app.versions((m, h) => m.versions(h, 1, null));
		type(app, 'a.tji', 'mine ');
		r.gh.commit(REPO, { files: { 'demo/a.tji': 'theirs one\n' } });
		await app.sync!.sync();
		await vi.waitFor(() => expect(app.sync?.status.kind).toBe('conflict'));
		await app.versions((m, h) => m.openVersion(h, page.versions[0]!));
		expect(await app.versions((m, h) => m.bringBack(h))).toBe(true);
		expect(text(app, 'a.tji')).toBe('# one\n');
		await vi.waitFor(async () => {
			expect(app.sync).not.toBeNull();
			await app.sync!.sync();
			expect([app.sync!.status.kind, text(app, 'a.tji')]).toEqual(['saved', 'theirs one\n']);
		});
	});

	it('says that it was not brought back when another tab has the plan', async () => {
		const { b, app, first } = await twoVersions();
		await app.versions((m, h) => m.openVersion(h, first));
		const other = await ready(b.tab());
		await other.openStored(app.past!.of);
		expect(other.readOnly).toBe(false);
		expect(await app.versions((m, h) => m.bringBack(h))).toBe(false);
		expect([app.past, app.readOnly, text(app, 'a.tji')]).toEqual([null, true, '# two\n']);
	});

	it('gives what its commit changed: against its parent, or all of it for the first', async () => {
		const { app, first, second } = await twoVersions();
		await app.versions((m, h) => m.openVersion(h, second));
		expect([...(await versionChanges(app.past!))]).toEqual([
			['a.tji', ['# one\n', '# two\n']],
			['b.tji', [null, '# new\n']],
		]);
		await app.versions((m, h) => m.openVersion(h, first));
		expect([...(await versionChanges(app.past!)).keys()]).toEqual(['a.tji', 'plan.tjp']);
	});

	it('is only looked at when its main file had another name', async () => {
		const { r, app } = await setup();
		r.gh.commit(REPO, { files: { 'demo/plan.tjp': null, 'demo/old.tjp': PLAN }, message: 'Old' });
		r.gh.commit(REPO, { files: { 'demo/plan.tjp': PLAN, 'demo/old.tjp': null }, message: 'New' });
		const page = await app.versions((m, h) => m.versions(h, 1, null));
		await app.versions((m, h) => m.openVersion(h, page.versions[1]!));
		expect(app.past?.only).toBe('entry');
		expect(await app.versions((m, h) => m.bringBack(h))).toBe(false);
		expect(app.past).not.toBeNull();
	});

	it('says so when the commit removed the plan', async () => {
		const { r, app } = await setup();
		r.gh.commit(REPO, { files: { 'demo/plan.tjp': null, 'demo/a.tji': null }, message: 'Gone' });
		const page = await app.versions((m, h) => m.versions(h, 1, null));
		expect(await app.versions((m, h) => m.openVersion(h, page.versions[0]!))).toEqual({
			kind: 'no-plan',
		});
		expect(app.past).toBeNull();
	});
});
