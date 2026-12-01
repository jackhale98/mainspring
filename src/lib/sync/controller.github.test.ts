// SPDX-License-Identifier: GPL-2.0-or-later
// The sync controller on the fake GitHub (phase-4.md 6.3, 7.3, 8, 13.1, 18.9, 18.10; sync/types.ts):
// a commit writes the checked snapshot with its generated message; the queue is stored before any
// network write, survives a reload and replays in order; queued commits plus a remote change go out
// as a chain under a merge commit with both parents; a pull with no local text is taken as one
// undo step, a pull with local text is merged; files the remote added come in with addFile outside
// the undo step; files the remote deleted are kept and never written back unchanged; a remote path
// that differs only by case is surfaced; nothing is ever deleted or forced.
import { afterEach, describe, expect, it } from 'vitest';
import { createHistory } from '../workspace/history';
import { edited, PLAN } from './merge-testing';
import { DIR, remoteTexts, syncRig, type Device } from './sync-testing';
import type { SyncStatus } from './types';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

async function rig(files: Readonly<Record<string, string>> = PLAN) {
	const r = await syncRig(files, 'github');
	const fake = r.gh!.gh;
	const device = async (o: Parameters<typeof r.device>[0] = {}) => {
		const d = await r.device(o);
		opened.push(d);
		return d;
	};
	return { ...r, fake, device, head: () => fake.head('octo/plans') };
}

/** Records every status the controller shows, by kind (and `what`, `why`). */
function watch(d: Device): string[] {
	const seen: string[] = [];
	d.c.onStatus((s: SyncStatus) => {
		const k =
			s.kind === 'working' ? `working:${s.what}` : s.kind === 'queued' ? `queued:${s.why}` : s.kind;
		if (seen.at(-1) !== k) seen.push(k);
	});
	return seen;
}

const recount = (d: Device) => d.c.core.recount();

describe('save on GitHub (6.5, 18.9)', () => {
	it('commits the checked snapshot with a generated message, and is saved', async () => {
		const r = await rig();
		const a = await r.device();
		const seen = watch(a);
		const before = r.head();
		a.type('plan.tjp', 'effort 3d', 'effort 5d');
		recount(a);
		expect(a.c.status).toEqual({ kind: 'changes', files: 1 });
		expect(a.c.unsent).toBe(true);
		const o = await a.c.save();
		expect(o).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(r.head()).not.toBe(before);
		expect(remoteTexts(r)['plan.tjp']).toBe(a.texts()['plan.tjp']);
		expect(r.fake.repo('octo/plans').commit(r.head()!)?.message).toBe(
			'Edit plan.tjp\n\nFiles: plan.tjp',
		);
		// Only the changed file was uploaded.
		expect(r.fake.requestsOf('createBlob')).toHaveLength(2);
		expect(a.c.status.kind).toBe('saved');
		expect(a.c.unsent).toBe(false);
		expect(seen).toEqual([
			'saved',
			'changes',
			'working:committing',
			'working:checking',
			'working:committing',
			'saved',
		]);
	});

	it('commits only the version the caller showed (T14 part two review B1)', async () => {
		const r = await rig();
		const a = await r.device();
		const before = r.head();
		a.type('plan.tjp', 'effort 3d', 'effort 5d');
		recount(a);
		const shown = a.ws.snapshot().version;
		// The text moved on after the sheet took its draft (a field applied, an undo, a merge).
		a.type('people.tji', '"QA"', '"Quality"');
		const o = await a.c.save({ version: shown });
		expect(o).toEqual({ kind: 'changed', version: a.ws.snapshot().version });
		expect(r.head()).toBe(before);
		expect(a.c.status.kind).toBe('changes');
		// Asked again with the version now, it commits both changes, as one commit of that version.
		const now = a.ws.snapshot().version;
		expect(await a.c.save({ version: now })).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(remoteTexts(r)['plan.tjp']).toContain('effort 5d');
		expect(remoteTexts(r)['people.tji']).toContain('Quality');
	});

	it('asks "Commit anyway" for engine errors on an ordinary commit, for that version only', async () => {
		const r = await rig();
		const a = await r.device({
			judge: (f) => ({ ok: !f['plan.tjp']?.includes('effort 0d') }),
		});
		a.type('plan.tjp', 'effort 3d', 'effort 0d');
		const o = await a.c.save();
		expect(o.kind).toBe('confirm');
		expect(r.fake.requestsOf('createCommit')).toHaveLength(0);
		const again = await a.c.save({ anyway: true });
		expect(again).toMatchObject({ kind: 'synced', pushed: 1 });
	});

	it('writes nothing when nothing changed', async () => {
		const r = await rig();
		const a = await r.device();
		const head = r.head();
		expect(await a.c.save()).toMatchObject({ kind: 'synced', pushed: 0 });
		expect(r.head()).toBe(head);
	});
});

describe('the offline queue (7.3, 8.1 #1)', () => {
	it('is stored before any write, survives a reload and replays in order', async () => {
		const r = await rig();
		let online = false;
		const a = await r.device({ online: () => online });
		const seen = watch(a);
		a.type('plan.tjp', 'effort 3d', 'effort 4d');
		expect(await a.c.save({ message: 'first' })).toEqual({
			kind: 'queued',
			writes: 1,
			why: 'offline',
		});
		a.type('people.tji', '"QA"', '"Quality"');
		expect(await a.c.save({ message: 'second' })).toMatchObject({ kind: 'queued', writes: 2 });
		expect(seen).toContain('queued:offline');
		expect(r.fake.requestsOf('createCommit')).toHaveLength(0);
		const stored = await a.store.open(a.c.core.d.id);
		expect(stored?.queue.map((w) => w.message)).toEqual(['first', 'second']);
		expect([...(stored?.queue[1]?.changed ?? [])]).toEqual(['people.tji']);
		online = true;
		const b = await a.reload({ online: () => online });
		opened.push(b);
		expect(b.c.queue).toHaveLength(2);
		const head = r.head();
		expect(await b.c.sync()).toMatchObject({ kind: 'synced', pushed: 2 });
		const [second, first] = r.fake.history('octo/plans');
		const repo = r.fake.repo('octo/plans');
		expect(repo.commit(first!)?.message).toBe('first');
		expect(repo.commit(first!)?.parents).toEqual([head]);
		expect(repo.commit(second!)?.message).toBe('second');
		expect(repo.commit(second!)?.parents).toEqual([first]);
		expect(remoteTexts(r)).toEqual(b.texts());
		expect(b.c.queue).toHaveLength(0);
		expect((await b.store.open(b.c.core.d.id))?.queue).toHaveLength(0);
		expect(b.c.status.kind).toBe('saved');
	});

	it('two queued commits and a remote change make a merge commit with both parents', async () => {
		const r = await rig();
		let online = false;
		const a = await r.device({ online: () => online });
		const start = r.head();
		a.type('plan.tjp', 'effort 3d', 'effort 4d');
		await a.c.save({ message: 'one' });
		a.type('plan.tjp', 'effort 2d', 'effort 6d');
		await a.c.save({ message: 'two' });
		// Another device changes another file meanwhile.
		const theirs = r.fake.commit('octo/plans', {
			files: { [`${DIR}/more.tji`]: PLAN['more.tji'].replace('effort 1d', 'effort 9d') },
		});
		online = true;
		const o = await a.c.sync();
		expect(o).toMatchObject({ kind: 'synced', pulled: true, pushed: 1 });
		const repo = r.fake.repo('octo/plans');
		const merge = repo.commit(r.head()!)!;
		expect(merge.parents).toHaveLength(2);
		expect(merge.parents[1]).toBe(theirs);
		const tip = repo.commit(merge.parents[0]!)!;
		expect(tip.message).toBe('two');
		const first = repo.commit(tip.parents[0]!)!;
		expect(first.message).toBe('one');
		expect(first.parents).toEqual([start]);
		expect(merge.message.startsWith('Merge changes from GitHub')).toBe(true);
		const want = { ...a.texts() };
		expect(want['more.tji']).toContain('effort 9d');
		expect(want['plan.tjp']).toContain('effort 6d');
		expect(remoteTexts(r)).toEqual(want);
		expect(a.c.queue).toHaveLength(0);
		expect(
			r.fake.requestsOf('updateRef').every((x) => (x.body as { force?: unknown }).force === false),
		).toBe(true);
	});
});

describe('pull (8.2, 18.8)', () => {
	it('takes remote text with no local text as one undo step, files it adds outside it', async () => {
		const r = await rig();
		const a = await r.device();
		const history = createHistory(a.ws);
		const files = edited(PLAN, { type: 'setAttr', task: 'x', attr: 'effort', value: '8d' });
		r.fake.commit('octo/plans', {
			files: {
				[`${DIR}/plan.tjp`]: `${files['plan.tjp']}include "new.tji"\n`,
				[`${DIR}/new.tji`]: 'task n "N" {\n  effort 1d\n}\n',
			},
		});
		const o = await a.c.sync();
		expect(o).toMatchObject({ kind: 'synced', pulled: true, pushed: 0 });
		expect(a.texts()).toEqual(remoteTexts(r));
		expect(history.top()?.label).toBe('Took changes from GitHub');
		history.undo();
		expect(a.texts()['plan.tjp']).toBe(PLAN['plan.tjp']);
		// The added file stays (adding a file is not an undo step) with the remote's text.
		expect(a.texts()['new.tji']).toBe('task n "N" {\n  effort 1d\n}\n');
		history.dispose();
	});
});
