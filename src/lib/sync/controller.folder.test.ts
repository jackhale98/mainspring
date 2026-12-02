// SPDX-License-Identifier: GPL-2.0-or-later
// The sync controller on a folder (phase-4.md 7.2, 18.6, 18.9; sync/types.ts; types.ts contract
// notes T5), over the in-memory File System Access fake: Save writes only the changed files, never
// waiting for a check; a folder that changed on disk is read, merged by text and written again,
// also when only content changed with the same stamps (the revision does not move); an external
// change with no local text is reloaded as one undo step; an added file a failed write left empty
// takes ours; files with invalid bytes ask first; nothing is ever deleted.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHistory } from '../workspace/history';
import { PLAN } from './merge-testing';
import { engineMessage, remoteTexts, syncRig, type Device } from './sync-testing';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

async function rig(files: Readonly<Record<string, string>> = PLAN) {
	const r = await syncRig(files, 'folder');
	const fs = r.fs!;
	const d = await r.device({ judge: () => ({ ok: false }) });
	opened.push(d);
	return { r, fs, d };
}

describe('save to a folder (7.2, 18.9)', () => {
	it('writes only the changed files at once, though the plan does not schedule', async () => {
		const { r, fs, d } = await rig();
		const stamp = fs.stamp('people.tji');
		fs.advance(5000);
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		const o = await d.c.save();
		expect(o).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(d.runner.checks).toBe(0);
		expect(remoteTexts(r)).toEqual(d.texts());
		expect(fs.stamp('people.tji')).toEqual(stamp);
		expect(d.c.status.kind).toBe('saved');
		expect(await d.c.save()).toMatchObject({ kind: 'synced', pushed: 0 });
	});

	it('merges what changed on disk meanwhile and writes again (moved)', async () => {
		const { r, fs, d } = await rig();
		fs.advance(5000);
		fs.put('more.tji', PLAN['more.tji'].replace('effort 1d', 'effort 6d'));
		fs.advance(5000);
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		const history = createHistory(d.ws);
		const o = await d.c.save();
		expect(o).toMatchObject({ kind: 'synced', pulled: true, pushed: 1 });
		expect(d.texts()['more.tji']).toContain('effort 6d');
		expect(remoteTexts(r)).toEqual(d.texts());
		expect(history.top()?.label).toBe('Merged changes from disk');
		history.dispose();
	});

	it('merges by text when only content changed with the same stamps (the revision stays)', async () => {
		const { r, fs, d } = await rig();
		const before = fs.stamp('more.tji');
		// Another program writes the same size within the clock's tick.
		fs.put('more.tji', PLAN['more.tji'].replace('effort 1d', 'effort 7d'), before.lastModified);
		expect(fs.stamp('more.tji')).toEqual(before);
		d.type('more.tji', 'allocate qa', 'allocate dev');
		const o = await d.c.save();
		expect(o.kind).toBe('synced');
		expect(d.texts()['more.tji']).toContain('effort 7d');
		expect(d.texts()['more.tji']).toContain('allocate dev');
		expect(remoteTexts(r)).toEqual(d.texts());
	});

	it('asks before writing a changed file that had bytes that are not UTF-8 (18.11)', async () => {
		const r = await syncRig(PLAN, 'folder');
		r.fs!.put('notes.tji', new Uint8Array([0x23, 0x20, 0xe9, 0x0a]));
		const d = await r.device();
		opened.push(d);
		d.type('notes.tji', '\n', '\n# more\n');
		const o = await d.c.save();
		expect(o).toMatchObject({ kind: 'confirm', lossy: ['notes.tji'], errors: [] });
		expect(await d.c.save({ anyway: true })).toMatchObject({ kind: 'synced', pushed: 1 });
	});
});

describe('"Save to the folder automatically" (18.6)', () => {
	it('is off by default; on, a change is written a moment after the last one', async () => {
		const { r, d } = await rig();
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		await new Promise((x) => setTimeout(x, 50));
		expect(remoteTexts(r)['plan.tjp']).toBe(PLAN['plan.tjp']);
		const on = await r.device({ autoSaveMs: 10 });
		opened.push(on);
		on.type('plan.tjp', 'effort 3d', 'effort 6d');
		await vi.waitFor(() => expect(remoteTexts(r)['plan.tjp']).toContain('effort 6d'));
		await vi.waitFor(() => expect(on.c.status.kind).toBe('saved'));
	});
});

describe('turning "Save to the folder automatically" on and off while the plan is open (T17)', () => {
	it('on, the next change is written a moment later and the location says so; off, it is not', async () => {
		const r = await syncRig(PLAN, 'folder');
		const d = await r.device({ autoSaveMs: 10, autoSaveOn: false });
		opened.push(d);
		expect(d.c.location).toMatchObject({ kind: 'folder', autoSave: false });
		d.c.setAutoSave(true);
		expect(d.c.location).toMatchObject({ autoSave: true });
		d.type('plan.tjp', 'effort 3d', 'effort 6d');
		await vi.waitFor(() => expect(remoteTexts(r)['plan.tjp']).toContain('effort 6d'));

		d.c.setAutoSave(false);
		expect(d.c.location).toMatchObject({ autoSave: false });
		d.type('plan.tjp', 'effort 6d', 'effort 7d');
		await new Promise((x) => setTimeout(x, 60));
		expect(remoteTexts(r)['plan.tjp']).toContain('effort 6d');
	});

	it('turned off before the moment is over, a change already waiting is not written', async () => {
		const r = await syncRig(PLAN, 'folder');
		const d = await r.device({ autoSaveMs: 30 });
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 6d');
		d.c.setAutoSave(false);
		await new Promise((x) => setTimeout(x, 120));
		expect(remoteTexts(r)['plan.tjp']).toBe(PLAN['plan.tjp']);
	});

	it('turned on with changes already waiting, saves them', async () => {
		const r = await syncRig(PLAN, 'folder');
		const d = await r.device({ autoSaveMs: 10, autoSaveOn: false });
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 6d');
		await vi.waitFor(() => expect(d.c.status.kind).toBe('changes'));
		d.c.setAutoSave(true);
		await vi.waitFor(() => expect(remoteTexts(r)['plan.tjp']).toContain('effort 6d'));
	});
});

describe('a resolved conflict (8.3; T16 review M1)', () => {
	it('is checked by the engine: a merge that does not schedule says so, and Save is not blocked (18.9)', async () => {
		const { fs, d } = await rig();
		d.runner.judge = (f) =>
			(f['plan.tjp'] ?? '').includes('depends !nope')
				? { messages: [engineMessage('error', 'task_depends_unknown', 4)] }
				: {};
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		fs.advance(5000);
		fs.put('plan.tjp', PLAN['plan.tjp'].replace('effort 3d', 'effort 9d'));
		expect(await d.c.sync()).toEqual({ kind: 'conflict', conflicts: 1 });
		const id = d.c.conflict!.merge.conflicts[0]!.id;
		const o = await d.c.resolve([{ conflict: id, take: { text: 'effort 6d\n  depends !nope' } }]);
		expect(o).toMatchObject({ kind: 'merged', commit: true });
		if (o.kind !== 'merged') throw new Error('unreachable');
		expect(o.errors?.map((e) => e.messageId)).toEqual(['task_depends_unknown']);
		// Never `blocked`: a folder saves what it has.
		expect(d.c.status.kind).toBe('changes');
		expect(await d.c.save()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(new TextDecoder().decode(fs.bytes('plan.tjp')!)).toContain('depends !nope');
	});

	it('answers plainly (no errors) when the merged text schedules', async () => {
		const { fs, d } = await rig();
		d.runner.judge = () => ({});
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		fs.advance(5000);
		fs.put('plan.tjp', PLAN['plan.tjp'].replace('effort 3d', 'effort 9d'));
		await d.c.sync();
		const id = d.c.conflict!.merge.conflicts[0]!.id;
		expect(await d.c.resolve([{ conflict: id, take: 'ours' }])).toEqual({
			kind: 'merged',
			commit: true,
		});
	});
});

describe('changes on disk (7.2)', () => {
	it('are reloaded as one undo step when there is no local text; a file deleted on disk is kept', async () => {
		const { fs, d } = await rig();
		const history = createHistory(d.ws);
		fs.advance(5000);
		fs.put('plan.tjp', PLAN['plan.tjp'].replace('effort 3d', 'effort 9d'));
		fs.remove('more.tji');
		const o = await d.c.sync();
		expect(o).toMatchObject({ kind: 'synced', pulled: true });
		expect(d.texts()['plan.tjp']).toContain('effort 9d');
		expect(d.texts()['more.tji']).toBe(PLAN['more.tji']);
		expect([...d.c.core.base.kept]).toEqual(['more.tji']);
		expect(history.top()?.label).toBe('Reloaded from disk');
		// Saving another change does not write the kept file back.
		d.type('people.tji', '"QA"', '"Quality"');
		await d.c.save();
		expect(fs.bytes('more.tji')).toBeNull();
		history.dispose();
	});

	it('takes ours for an added file a failed write left empty on disk', async () => {
		const { r, fs, d } = await rig();
		d.ws.addFile('extra.tji', 'resource ops "Ops"\n');
		// A save that created the file and failed before its content (types.ts notes T5).
		fs.put('extra.tji', '');
		fs.advance(5000);
		const o = await d.c.sync();
		expect(o.kind).toBe('synced');
		expect(d.texts()['extra.tji']).toBe('resource ops "Ops"\n');
		expect(d.c.conflict).toBeNull();
		await d.c.save();
		expect(remoteTexts(r)['extra.tji']).toBe('resource ops "Ops"\n');
	});

	it('only touched (the same text): the revision moves and nothing is asked', async () => {
		const { fs, d } = await rig();
		fs.advance(5000);
		fs.touch('plan.tjp');
		const before = d.c.core.base.revision;
		expect(await d.c.sync()).toMatchObject({ kind: 'synced', pulled: false });
		expect(d.c.core.base.revision).not.toBe(before);
	});
});
