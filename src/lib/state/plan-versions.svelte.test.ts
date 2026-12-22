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
import { githubClient } from '../storage/github/github-shared';
import { githubRig } from '../storage/testing/github-rig';
import { FakeEngineClient } from '../workspace/testing/fake-engine-client';
import type { AppState } from './app.svelte';
import { browser, disposeOpened, ready } from './plan-files-testing';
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
		type(app, 'a.tji', '# mine\n');
		expect(await app.versions((m, h) => m.switchBranch(h, 'later'))).toEqual({ kind: 'done' });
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
