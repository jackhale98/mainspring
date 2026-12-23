// SPDX-License-Identifier: GPL-2.0-or-later
// What the conflict view does (conflict-flow.svelte.ts; phase-4.md 8.3), on a real sync controller over
// the fake GitHub: choices are kept across closing, Later applies nothing even when every conflict has a
// choice, Apply merges the text as it is then and keeps the choices whose conflict is still there, and
// the result says what the engine's check found.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../state/app.svelte';
import { edited, PLAN } from './merge-testing';
import { ConflictFlow } from './conflict-flow.svelte';
import type { SyncOutcome } from './types';
import { FakeCloud } from './cloud-testing';
import { DIR, engineMessage, syncRig, type Device, type Judge } from './sync-testing';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

const X_EFFORT = (v: string) =>
	edited(PLAN, { type: 'setAttr', task: 'x', attr: 'effort', value: v });

/** A page's worth of app around the controller: the flags the view sets and what it calls. */
function appOf(d: Device) {
	const app = {
		sync: d.c,
		workspace: d.ws,
		planLabel: 'demo',
		conflictOpen: true,
		commitOpen: false,
		shell: { showInText: vi.fn() },
		edits: { say: vi.fn() },
	};
	return app as unknown as AppState & typeof app;
}

async function conflicted(o: { judge?: Judge } = {}) {
	const r = await syncRig(PLAN, 'github');
	const fake = r.gh!.gh;
	const d = await r.device(o);
	opened.push(d);
	d.type('plan.tjp', 'effort 3d', 'effort 5d');
	d.type('plan.tjp', 'effort 2d', 'effort 7d');
	const theirs = edited(X_EFFORT('8d'), {
		type: 'setAttr',
		task: 't',
		attr: 'effort',
		value: '9d',
	});
	fake.commit('octo/plans', {
		files: { [`${DIR}/plan.tjp`]: theirs['plan.tjp']! },
		author: 'octocat',
	});
	expect(await d.c.sync()).toEqual({ kind: 'conflict', conflicts: 2 });
	return { d, r, theirs: theirs['plan.tjp']! };
}

const ids = (d: Device) => d.c.conflict!.merge.conflicts.map((c) => c.id);

describe('opening', () => {
	it('shows the merge of the text now, with a header from the stored remote side', async () => {
		const { d } = await conflicted();
		d.type('plan.tjp', 'effort 5d', 'effort 6d');
		const flow = new ConflictFlow(appOf(d), { now: () => Date.now() });
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		expect(flow.conflicts.map((c) => c.ours)).toEqual(['effort 6d', 'effort 7d']);
		expect(flow.header).toMatch(/^2 conflicts with GitHub: commit [0-9a-f]{7} by octocat/);
		expect(flow.groups.map((g) => g.title)).toEqual(['X', 'T']);
		expect(flow.complete).toBe(false);
		flow.stop();
	});
});

describe('choices', () => {
	it('are kept when the view closes, and come back when it opens', async () => {
		const { d } = await conflicted();
		const app = appOf(d);
		const a = new ConflictFlow(app);
		a.start();
		a.pick(a.conflicts[0]!, 'theirs');
		a.stop();
		const b = new ConflictFlow(app);
		b.start();
		expect(b.drafts.picks.get(ids(d)[0]!)).toBe('theirs');
		expect(b.remaining.map((c) => c.id)).toEqual([ids(d)[1]]);
		b.stop();
	});

	it('Later stores them and applies nothing, also when every conflict has one', async () => {
		const { d } = await conflicted();
		const before = d.texts();
		const app = appOf(d);
		const flow = new ConflictFlow(app);
		flow.start();
		for (const c of flow.conflicts) flow.pick(c, 'theirs');
		expect(flow.complete).toBe(true);
		flow.later();
		expect(app.conflictOpen).toBe(false);
		await vi.waitFor(async () => {
			const stored = await d.store.open(d.c.core.d.id);
			expect(stored?.conflict?.choices).toHaveLength(2);
		});
		expect(d.texts()).toEqual(before);
		expect(d.c.status.kind).toBe('conflict');
		// A fresh page: the stored choices are the view's choices.
		const e = await d.reload();
		opened.push(e);
		const again = new ConflictFlow(appOf(e));
		again.start();
		expect(again.complete).toBe(true);
		again.stop();
	});

	it('an Edit… that was typed is stored and comes back as the field’s text', async () => {
		const { d } = await conflicted();
		const flow = new ConflictFlow(appOf(d));
		flow.start();
		flow.type(flow.conflicts[0]!, 'effort 6d');
		flow.later();
		await vi.waitFor(async () => {
			expect((await d.store.open(d.c.core.d.id))?.conflict?.choices).toHaveLength(1);
		});
		const e = await d.reload();
		opened.push(e);
		const again = new ConflictFlow(appOf(e));
		again.start();
		expect(again.drafts.picks.size).toBe(1);
		expect(again.drafts.edits.get(ids(e)[0]!)).toBe('effort 6d');
		again.stop();
	});
});

describe('Apply', () => {
	it('applies exactly what resolve makes of the choices, as one merge the check passed', async () => {
		const { d, theirs } = await conflicted();
		const flow = new ConflictFlow(appOf(d));
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		flow.pick(flow.conflicts[0]!, 'theirs');
		flow.pick(flow.conflicts[1]!, 'ours');
		await flow.apply();
		expect(flow.step).toBe('done');
		expect(flow.done).toEqual({ kind: 'ok', commit: true });
		const want = theirs.replace('effort 9d', 'effort 7d');
		expect(d.texts()['plan.tjp']).toBe(want);
		expect(d.c.conflict).toBeNull();
	});

	it('merges the text as it is then and keeps the choice of a conflict that is still there', async () => {
		const { d, theirs } = await conflicted();
		const app = appOf(d);
		const flow = new ConflictFlow(app);
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		const [x, t] = flow.conflicts as [
			(typeof flow.conflicts)[number],
			(typeof flow.conflicts)[number],
		];
		flow.pick(x, 'theirs');
		flow.pick(t, 'ours');
		flow.later();
		flow.stop();
		// Editing went on: inside the first conflict's line, and a new conflict elsewhere.
		d.type('plan.tjp', 'effort 5d', 'effort 6d');
		const reopened = new ConflictFlow(app);
		reopened.start();
		await vi.waitFor(() => expect(reopened.fresh).toBe(true));
		expect(reopened.complete).toBe(true);
		await reopened.apply();
		expect(reopened.done).toEqual({ kind: 'ok', commit: true });
		expect(d.texts()['plan.tjp']).toBe(theirs.replace('effort 9d', 'effort 7d'));
	});

	it('does not apply while a conflict has no choice, and says so when the text brought a new one', async () => {
		const { d } = await conflicted();
		const flow = new ConflictFlow(appOf(d));
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		const before = d.texts();
		// Only the first has a choice: `resolve` answers `conflict` and applies nothing.
		flow.pick(flow.conflicts[0]!, 'ours');
		await flow.apply();
		expect(flow.step).toBe('choose');
		expect(flow.note).toEqual({ kind: 'again', conflicts: 1 });
		expect(d.texts()).toEqual(before);
		expect(flow.remaining).toHaveLength(1);
	});

	it('says that a merge that does not schedule is blocked, with the errors', async () => {
		const judge: Judge = (f) =>
			(f['plan.tjp'] ?? '').includes('effort 8d')
				? { messages: [engineMessage('error', 'task_overspecified', 3)] }
				: {};
		const { d } = await conflicted({ judge });
		const flow = new ConflictFlow(appOf(d));
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		flow.pick(flow.conflicts[0]!, 'theirs');
		flow.pick(flow.conflicts[1]!, 'ours');
		await flow.apply();
		expect(flow.step).toBe('done');
		expect(flow.done?.kind).toBe('blocked');
		expect(d.c.status.kind).toBe('blocked');
	});

	it('opens the Commit sheet for GitHub’s Commit merge, and closes the view', async () => {
		const { d } = await conflicted();
		const app = appOf(d);
		const flow = new ConflictFlow(app);
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		for (const c of flow.conflicts) flow.pick(c, 'ours');
		await flow.apply();
		await flow.commit();
		expect(app.conflictOpen).toBe(false);
		expect(app.commitOpen).toBe(true);
	});
});

describe('a folder', () => {
	it('is the same flow, and its result is Saved, not committed', async () => {
		const r = await syncRig(PLAN, 'folder');
		const d = await r.device();
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		r.fs!.advance(5000);
		r.fs!.put('plan.tjp', X_EFFORT('8d')['plan.tjp']!);
		expect(await d.c.sync()).toEqual({ kind: 'conflict', conflicts: 1 });
		const save = vi.fn(async (): Promise<SyncOutcome | null> => ({
			kind: 'synced',
			revision: 'r',
			pulled: false,
			pushed: 1,
		}));
		const app = appOf(d);
		const flow = new ConflictFlow(app, { saveFolder: save });
		flow.start();
		expect(flow.place).toBe('folder');
		expect(flow.header).toMatch(/^1 conflict with the folder: changed on disk/);
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		flow.pick(flow.conflicts[0]!, 'ours');
		await flow.apply();
		expect(flow.done).toEqual({ kind: 'ok', commit: true });
		await flow.commit();
		expect(save).toHaveBeenCalledOnce();
		expect(app.commitOpen).toBe(false);
	});
});

describe('the review round (T16)', () => {
	it('says no conflicts are left when editing made yours the same as theirs (L1)', async () => {
		const { d } = await conflicted();
		d.type('plan.tjp', 'effort 5d', 'effort 8d');
		d.type('plan.tjp', 'effort 7d', 'effort 9d');
		const flow = new ConflictFlow(appOf(d));
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		expect(flow.conflicts).toEqual([]);
		expect(flow.header).toBe('No conflicts are left. Apply takes in the other side’s changes.');
		expect(flow.complete).toBe(true);
		await flow.apply();
		expect(flow.done).toMatchObject({ kind: 'ok' });
	});

	async function folderMerged(save: () => Promise<SyncOutcome | null>) {
		const r = await syncRig(PLAN, 'folder');
		const d = await r.device();
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		r.fs!.advance(5000);
		r.fs!.put('plan.tjp', X_EFFORT('8d')['plan.tjp']!);
		await d.c.sync();
		const app = appOf(d);
		const flow = new ConflictFlow(app, { saveFolder: save });
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		flow.pick(flow.conflicts[0]!, 'ours');
		await flow.apply();
		return { flow, app, d };
	}

	it('a folder merge that does not schedule is not called scheduled, and Save stays (M1)', async () => {
		const r = await syncRig(PLAN, 'folder');
		const d = await r.device({
			judge: (f) =>
				(f['plan.tjp'] ?? '').includes('depends !nope')
					? { messages: [engineMessage('error', 'task_depends_unknown', 4)] }
					: {},
		});
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		r.fs!.advance(5000);
		r.fs!.put('plan.tjp', X_EFFORT('8d')['plan.tjp']!);
		await d.c.sync();
		const flow = new ConflictFlow(appOf(d));
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		flow.type(flow.conflicts[0]!, 'effort 6d\n  depends !nope');
		await flow.apply();
		expect(flow.done).toMatchObject({ kind: 'ok', commit: true });
		expect(flow.done?.kind === 'ok' && flow.done.errors?.length).toBe(1);
		expect(d.c.status.kind).toBe('changes');
	});

	it('a Save that finds the folder moved again goes back to choosing (L2)', async () => {
		const { flow } = await folderMerged(async () => ({ kind: 'conflict', conflicts: 1 }));
		await flow.commit();
		expect(flow.step).toBe('choose');
		expect(flow.note).toEqual({ kind: 'again', conflicts: 1 });
	});

	it('a Save that needs access, or fails, says so on the result and keeps the view (L2)', async () => {
		const a = await folderMerged(async () => ({ kind: 'needs-access', access: 'prompt' }));
		await a.flow.commit();
		expect(a.app.conflictOpen).toBe(true);
		expect(a.flow.problem).toEqual({
			text: 'Allow access to the folder again, then save.',
			reconnect: true,
		});
		const b = await folderMerged(async () => ({
			kind: 'failed',
			error: { kind: 'server', message: 'x' } as never,
		}));
		await b.flow.commit();
		expect(b.app.conflictOpen).toBe(true);
		expect(b.flow.problem?.reconnect).toBe(false);
	});

	it('a Save that wrote closes the view and says so (L2)', async () => {
		const { flow, app } = await folderMerged(async () => ({
			kind: 'synced',
			revision: 'r',
			pulled: false,
			pushed: 1,
		}));
		await flow.commit();
		expect(app.conflictOpen).toBe(false);
		expect(app.edits.say).toHaveBeenCalledWith('Saved to the folder.');
	});

	it('a view closed while it applies says how it went, and its choices are not kept (L3)', async () => {
		const { d } = await conflicted();
		const app = appOf(d);
		const flow = new ConflictFlow(app);
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		for (const c of flow.conflicts) flow.pick(c, 'ours');
		const applying = flow.apply();
		// Closed at once (Escape): the sheet goes, the merge still applies.
		flow.later();
		flow.stop();
		await applying;
		expect(app.edits.say).toHaveBeenCalledWith(
			'The plan schedules. Commit the merge to send it to GitHub.',
			false,
		);
		expect(d.c.conflict).toBeNull();
		const again = new ConflictFlow(app);
		again.start();
		expect(again.drafts.picks.size).toBe(0);
	});

	it('a view closed while it applies tells a blocked merge with its next step (L3)', async () => {
		const judge: Judge = (f) =>
			(f['plan.tjp'] ?? '').includes('effort 8d')
				? { messages: [engineMessage('error', 'task_overspecified', 3)] }
				: {};
		const { d } = await conflicted({ judge });
		const app = appOf(d);
		const flow = new ConflictFlow(app);
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		flow.pick(flow.conflicts[0]!, 'theirs');
		flow.pick(flow.conflicts[1]!, 'ours');
		const applying = flow.apply();
		flow.later();
		flow.stop();
		await applying;
		const [text, sticky] = app.edits.say.mock.calls.at(-1) as [string, boolean];
		expect(text).toMatch(/cannot be committed/);
		expect(text).toMatch(/Sync panel/);
		expect(sticky).toBe(true);
	});
});

describe('a plan in OneDrive (ADR-0028)', () => {
	it.each([
		[{ kind: 'synced', revision: 'r', pulled: false, pushed: 1 }],
		[{ kind: 'queued', writes: 1, why: 'offline' }],
	] as [SyncOutcome][])('saves its result, without the Commit sheet (%o)', async (o) => {
		const cloud = new FakeCloud({ ...PLAN });
		const { d } = await cloud.device('me');
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		cloud.put('plan.tjp', X_EFFORT('8d')['plan.tjp']!);
		expect(await d.c.sync()).toEqual({ kind: 'conflict', conflicts: 1 });
		const save = vi.fn(() => Promise.resolve(o));
		const app = appOf(d);
		const flow = new ConflictFlow(app, { saveFolder: save });
		flow.start();
		await vi.waitFor(() => expect(flow.fresh).toBe(true));
		flow.pick(flow.conflicts[0]!, 'ours');
		await flow.apply();
		await flow.commit();
		expect(save).toHaveBeenCalledOnce();
		expect(app.commitOpen).toBe(false);
		expect(app.conflictOpen).toBe(false);
	});
});
