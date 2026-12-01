// SPDX-License-Identifier: GPL-2.0-or-later
// The app and its sync controller (T7; state/app-storage.ts, phase-4.md 6.7): a stored plan this tab
// owns gets a controller from its lazy chunk (browser-only for a plan only in this browser, the
// provider's for a folder or GitHub), `statusOf` reads it unchanged, `dirty` widens to what the
// provider does not have while switching plans asks only about changes this tab could not keep,
// and a plan opened from GitHub commits through it.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleOutcome } from '../../engine/client';
import type { ScheduleRequest } from '../../engine/protocol';
import { githubClient } from '../storage/github/github-shared';
import { githubRig } from '../storage/testing/github-rig';
import { statusOf } from '../sync/shown';
import { FakeEngineClient, flush } from '../workspace/testing/fake-engine-client';
import { browser, disposeOpened, ready } from './plan-files-testing';

/** An engine that answers every run at once, ok. */
class AutoEngine extends FakeEngineClient {
	override schedule(request: ScheduleRequest): Promise<ScheduleOutcome> {
		const p = super.schedule(request);
		queueMicrotask(() => this.done(request.revision));
		return p;
	}
}

afterEach(() => disposeOpened());

describe('the app and its sync controller (T7)', () => {
	it('gives a new plan a browser-only controller, which statusOf shows', async () => {
		const b = browser(undefined, { client: () => new AutoEngine() });
		const a = await ready(b.tab());
		expect(a.sync).toBeNull();
		expect(await a.openNewPlan({ name: 'Mine', start: '2027-01-04', timezone: null })).toBe(true);
		await vi.waitFor(() => expect(a.sync?.location).toEqual({ kind: 'browser' }));
		expect(a.sync?.status.kind).toBe('browser-only');
		expect(statusOf(a).kind).toBe('browser-only');
		expect(a.dirty).toBe(false);
	});

	it('opens a GitHub folder, commits through the controller; dirty is what GitHub lacks', async () => {
		const gh = githubRig();
		githubClient(gh.client);
		gh.gh.seedRepo({
			owner: 'octo',
			name: 'plans',
			files: { 'demo/plan.tjp': 'project p "P" 2027-01-04 +1m\ntask t "T" {\n  effort 1d\n}\n' },
		});
		const account = await gh.signIn();
		const loc = gh.loc(account, { dir: 'demo' });
		const b = browser(undefined, { client: () => new AutoEngine() });
		const a = await ready(b.tab());
		expect(await a.openGitHub(loc)).toBe(true);
		await vi.waitFor(() => expect(a.sync?.location).toEqual(loc));
		expect(a.planLabel).toBe('plans/demo');
		await vi.waitFor(() => expect(a.sync?.status.kind).toBe('saved'));
		const ws = a.workspace!;
		const s = ws.state('plan.tjp');
		const at = s.doc.toString().indexOf('1d');
		ws.commit('plan.tjp', s.update({ changes: { from: at, to: at + 2, insert: '2d' } }), 'typing');
		await vi.waitFor(() => expect(a.sync?.status).toEqual({ kind: 'changes', files: 1 }));
		expect(a.dirty).toBe(true);
		expect(a.unkept).toBe(false);
		// The update's Reload (T11, ADR-0012 amendment): unsent changes are stored, so nothing asks;
		// a commit in flight does.
		expect(a.reloadQuestion).toBeNull();
		// The conflict view (T16) is open exactly while `conflictOpen` is set: Reload asks first.
		a.conflictOpen = true;
		expect(a.conflictViewOpen).toBe(true);
		expect(a.reloadQuestion).toBe('conflict');
		a.conflictOpen = false;
		expect(a.conflictViewOpen).toBe(false);
		expect(a.reloadQuestion).toBeNull();
		let done = false;
		const seen = new Set<string | null>();
		const saving = a.sync!.save().finally(() => (done = true));
		while (!done) {
			seen.add(a.reloadQuestion);
			await new Promise((r) => setTimeout(r, 0));
		}
		expect(seen).toContain('saving');
		const o = await saving;
		expect(a.reloadQuestion).toBeNull();
		expect(o).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(gh.gh.text('octo/plans', 'demo/plan.tjp')).toContain('effort 2d');
		expect(a.dirty).toBe(false);
		// Opened again (it is kept here), it is the same stored plan.
		const id = a.storedId;
		expect(await a.openGitHub(loc)).toBe(true);
		expect(a.storedId).toBe(id);
		await flush();
	});

	it('clears what was asked of the controller when its plan goes (T14 part two review M3)', async () => {
		const b = browser(undefined, { client: () => new AutoEngine() });
		const a = await ready(b.tab());
		expect(await a.openNewPlan({ name: 'Mine', start: '2027-01-04', timezone: null })).toBe(true);
		await vi.waitFor(() => expect(a.sync).not.toBeNull());
		// Another plan opens: a stale request must not open the conflict view or the sheet on it.
		a.conflictOpen = true;
		a.commitOpen = true;
		expect(await a.openNewPlan({ name: 'Other', start: '2027-01-04', timezone: null })).toBe(true);
		expect(a.conflictOpen).toBe(false);
		expect(a.commitOpen).toBe(false);
	});
});
