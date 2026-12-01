// SPDX-License-Identifier: GPL-2.0-or-later
// Regressions of the T7 re-check's low findings (each failed before its fix):
// - a pending merge of a revision the branch no longer reaches (forced back to the base) is dropped
//   when the head is the base, so an ordinary commit with errors asks "Commit anyway" again;
// - a folder with "Save to the folder automatically" saves after a resolution that changed no text;
// - after `sync()` answers "Commit merge" (`merged`, commit), an old offline wait no longer shows.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { edited, PLAN } from './merge-testing';
import { DIR, remoteTexts, syncRig, type Device } from './sync-testing';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

const X = (v: string) =>
	edited(PLAN, { type: 'setAttr', task: 'x', attr: 'effort', value: v })['plan.tjp']!;

describe('a pending merge the branch no longer reaches', () => {
	it('is dropped when the head is the base: errors ask again, nothing is blocked', async () => {
		const r = await syncRig(PLAN, 'github');
		const d = await r.device({
			judge: (f) => ({ ok: !(f['plan.tjp'] ?? '').includes('effort 0d') }),
		});
		opened.push(d);
		const c = d.c.core;
		await c.setBase({
			...c.base,
			merge: {
				chain: null,
				over: new Map(),
				accepted: false,
				edits: [],
				pending: {
					revision: 'f'.repeat(40),
					theirs: { ...c.base, author: null, at: null },
					ours: new Map(),
				},
			},
		});
		expect(await d.c.sync()).toMatchObject({ kind: 'synced' });
		expect(c.base.merge ?? null).toBeNull();
		d.type('plan.tjp', 'effort 3d', 'effort 0d');
		expect((await d.c.save()).kind).toBe('confirm');
	});
});

describe('"Save to the folder automatically" after a resolution', () => {
	it('saves when the resolution kept ours and changed no text', async () => {
		const r = await syncRig(PLAN, 'folder');
		const d = await r.device({ autoSaveMs: 10 });
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 5d');
		// Before the autosave fires, the folder changes the same value.
		r.fs!.advance(5000);
		r.fs!.put('plan.tjp', X('8d'));
		expect((await d.c.sync()).kind).toBe('conflict');
		const id = d.c.conflict!.merge.conflicts[0]!.id;
		expect(await d.c.resolve([{ conflict: id, take: 'ours' }])).toEqual({
			kind: 'merged',
			commit: true,
		});
		await vi.waitFor(() => expect(remoteTexts(r)['plan.tjp']).toContain('effort 5d'));
	});
});

describe('Commit merge after an offline wait', () => {
	it('reads changes, not queued offline', async () => {
		const r = await syncRig(PLAN, 'github');
		let online = false;
		const d = await r.device({ online: () => online });
		opened.push(d);
		d.type('people.tji', '"QA"', '"Quality"');
		expect(await d.c.save({ message: 'one' })).toMatchObject({ kind: 'queued', why: 'offline' });
		// More typed after the commit, so the merge commit waits for the person.
		d.type('more.tji', 'effort 1d', 'effort 4d');
		r.gh!.gh.commit('octo/plans', { files: { [`${DIR}/plan.tjp`]: X('8d') } });
		online = true;
		expect(await d.c.sync()).toEqual({ kind: 'merged', commit: true });
		expect(d.c.status.kind).toBe('changes');
	});
});
