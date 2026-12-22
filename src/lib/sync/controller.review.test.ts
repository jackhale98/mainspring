// SPDX-License-Identifier: GPL-2.0-or-later
// Regressions of the T7 review (each failed before its fix):
// - C1: a plan closed while a pull merges never moves the stored base past the stored text, so
//   the next commit cannot revert the other device's change;
// - H1: `sync()` makes the merge commit itself only from exactly the text the merge applied: text
//   typed during its check, or after a blocked merge, waits for an explicit Commit (18.6);
// - H2: a write that landed is never sent again: the base and the dequeue are one transaction;
// - M1: a push that needs a second merge still answers `synced`;
// - M2: the base has a summary after a pull and on open, so messages name what moved.
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeGitHub } from '../../../tests/fakes/github';
import { task } from '../workspace/testing/fake-engine-client';
import type { LocalStore } from '../storage/store-types';
import { StorageFailure, storageError } from '../storage/types';
import type { ScheduleCheck } from '../workspace/run-types';
import { edited, PLAN } from './merge-testing';
import { DIR, engineMessage, remoteTexts, syncRig, type Device, type Judge } from './sync-testing';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

async function rig(o: Parameters<Awaited<ReturnType<typeof syncRig>>['device']>[0] = {}) {
	const r = await syncRig(PLAN, 'github');
	const fake = r.gh!.gh;
	const d = await r.device(o);
	opened.push(d);
	const push = (files: Record<string, string>) =>
		fake.commit('octo/plans', {
			files: Object.fromEntries(Object.entries(files).map(([p, t]) => [`${DIR}/${p}`, t])),
		});
	return { r, fake, d, push };
}

/** Holds the runner's `n`th check (from 1) until `release()`; `started` resolves when it is asked. */
function gateCheck(d: Device, n: number) {
	const real = d.runner.checked.bind(d.runner);
	let calls = 0;
	let started!: () => void;
	let go!: () => void;
	const startedP = new Promise<void>((r) => (started = r));
	const goP = new Promise<void>((r) => (go = r));
	d.runner.checked = (v: number, s?: AbortSignal): Promise<ScheduleCheck | null> => {
		if (++calls !== n) return real(v, s);
		started();
		return goP.then(() => real(v, s));
	};
	return { started: startedP, release: go };
}

const X8 = () =>
	edited(PLAN, { type: 'setAttr', task: 'x', attr: 'effort', value: '8d' })['plan.tjp']!;

describe('C1: closing the plan during a pull-merge', () => {
	it('leaves the stored base and text as they were; the next commit keeps their change', async () => {
		const { r, d, push } = await rig();
		d.type('people.tji', '"QA"', '"Quality"');
		await d.c.core.d.flush();
		const before = d.c.core.base.revision;
		push({ 'plan.tjp': X8() });
		const gate = gateCheck(d, 1);
		const syncing = d.c.sync();
		await gate.started;
		d.c.dispose();
		gate.release();
		expect(await syncing).toEqual({ kind: 'cancelled' });
		const stored = await d.store.open(d.c.core.d.id);
		expect(stored?.base?.revision).toBe(before);
		expect(stored?.files.get('plan.tjp')).toBe(PLAN['plan.tjp']);
		const b = await d.reload();
		opened.push(b);
		expect(b.c.status).toEqual({ kind: 'changes', files: 1 });
		await b.c.sync();
		await b.c.save();
		expect(remoteTexts(r)['plan.tjp']).toContain('effort 8d');
		expect(remoteTexts(r)['people.tji']).toContain('"Quality"');
	});
});

describe('C1: a pull whose base could not be stored after applying', () => {
	it('is taken in again first by the next pull, so their change never reads as ours', async () => {
		const { r, d, push } = await rig();
		d.type('people.tji', '"QA"', '"Quality"');
		push({ 'plan.tjp': X8() });
		// The store refuses right after the merged text is applied (the flush after it).
		const core = d.c.core as unknown as { d: { flush: () => Promise<boolean> } };
		const real = core.d.flush;
		let calls = 0;
		core.d = { ...core.d, flush: () => (++calls === 2 ? Promise.resolve(false) : real()) };
		expect((await d.c.sync()).kind).toBe('failed');
		expect(d.texts()['plan.tjp']).toContain('effort 8d');
		core.d = { ...core.d, flush: real };
		// Their next change, to the same value: the 8d in the workspace is theirs, not a change of
		// ours, so it merges cleanly to their 9d (before the fix: a conflict, 8d "mine").
		push({
			'plan.tjp': edited(PLAN, { type: 'setAttr', task: 'x', attr: 'effort', value: '9d' })[
				'plan.tjp'
			]!,
		});
		expect((await d.c.sync()).kind).toBe('synced');
		await d.c.save();
		expect(remoteTexts(r)['plan.tjp']).toContain('effort 9d');
		expect(remoteTexts(r)['people.tji']).toContain('"Quality"');
	});
});

describe('H1: sync() commits only what the user committed', () => {
	it('text typed during the merge commit check waits for Commit', async () => {
		let online = false;
		const { r, fake, d, push } = await rig({ online: () => online });
		d.type('people.tji', '"QA"', '"Quality"');
		await d.c.save({ message: 'mine' });
		push({ 'plan.tjp': X8() });
		online = true;
		// Checks: before the merge, the merged text, then the merge commit's.
		const gate = gateCheck(d, 3);
		const syncing = d.c.sync();
		await gate.started;
		d.type('more.tji', 'effort 1d', 'effort 4d');
		gate.release();
		expect(await syncing).toEqual({ kind: 'merged', commit: true });
		expect(remoteTexts(r)['more.tji']).toBe(PLAN['more.tji']);
		expect(fake.repo('octo/plans').commit(fake.head('octo/plans')!)?.parents).toHaveLength(1);
		// The explicit Commit sends it all, under the merge commit.
		expect(await d.c.save()).toMatchObject({ kind: 'synced' });
		expect(remoteTexts(r)['more.tji']).toContain('effort 4d');
	});

	it('after a blocked merge, a fixed text with a draft is not sent by a sync', async () => {
		let online = false;
		const judge: Judge = (f) => ({
			messages: /end 2027-02-01[^]*depends !?t|depends !?t[^]*end 2027-02-01/.test(
				f['plan.tjp'] ?? '',
			)
				? [engineMessage('error', 'task_overspecified')]
				: [],
		});
		const { r, d, push } = await rig({ online: () => online, judge });
		d.type('plan.tjp', '  effort 3d\n', '  effort 3d\n  end 2027-02-01\n');
		await d.c.save({ message: 'end' });
		push({ 'plan.tjp': edited(PLAN, { type: 'addDepends', task: 'x', target: 't' })['plan.tjp']! });
		online = true;
		expect((await d.c.sync()).kind).toBe('blocked');
		d.type('plan.tjp', '  end 2027-02-01\n', '');
		d.type('more.tji', 'effort 1d', 'effort 4d');
		expect(await d.c.sync()).toEqual({ kind: 'merged', commit: true });
		expect(remoteTexts(r)['more.tji']).toBe(PLAN['more.tji']);
	});
});

describe('H2: a write that landed is never sent again', () => {
	it('the base and the dequeue are one transaction: a tab that dies between them sends nothing twice', async () => {
		const { r, fake, d } = await rig();
		const start = fake.history('octo/plans').length;
		const store = d.c.core.d.store as LocalStore;
		const dies = (): Promise<never> =>
			Promise.reject(new StorageFailure(storageError('server', 'the tab died')));
		(d.c.core as unknown as { d: object }).d = {
			...d.c.core.d,
			store: { ...store, dequeue: dies, written: dies, setBase: store.setBase.bind(store) },
		};
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		await d.c.save();
		const stored = await store.open(d.c.core.d.id);
		// Both or neither: the base stays where the queue says the write has not gone out.
		expect(stored?.queue).toHaveLength(1);
		expect(stored?.base?.revision).toBe(stored?.queue[0]?.base);
		const b = await d.reload();
		opened.push(b);
		expect(await b.c.sync()).toMatchObject({ kind: 'synced' });
		expect(fake.history('octo/plans')).toHaveLength(start + 1);
		expect(remoteTexts(r)['plan.tjp']).toContain('effort 4d');
	});
});

describe('H2: a write whose answer was lost', () => {
	it('is found on the remote and written there, never merged and sent again', async () => {
		let online = false;
		const { r, fake, d } = await rig({ online: () => online });
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		await d.c.save({ message: 'mine' });
		// The commit landed (the same text on the same base) but its answer never came back.
		const landed = fake.commit('octo/plans', {
			files: { [`${DIR}/plan.tjp`]: d.texts()['plan.tjp']! },
			author: 'octo',
		});
		const commits = fake.history('octo/plans').length;
		online = true;
		expect(await d.c.sync()).toMatchObject({ kind: 'synced', revision: landed });
		expect(fake.history('octo/plans')).toHaveLength(commits);
		expect(d.c.queue).toHaveLength(0);
		expect(remoteTexts(r)).toEqual(d.texts());
	});
});

describe('H2: a landed merge commit (a queue sent as a chain under a merge)', () => {
	/** Offline `one`, a change elsewhere, then the sync that sends the chain under a merge. */
	async function chained(o: Parameters<typeof syncRig>[2] = {}) {
		const r = await syncRig(PLAN, 'github', o);
		const fake = r.gh!.gh;
		let online = false;
		const d = await r.device({ online: () => online });
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		await d.c.save({ message: 'one' });
		const elsewhere = fake.commit('octo/plans', {
			files: { [`${DIR}/more.tji`]: PLAN['more.tji'].replace('1d', '2d') },
		});
		online = true;
		return { r, fake, d, elsewhere, goOffline: () => (online = false) };
	}

	/** The history is one merge of `one` and the change elsewhere, never a second merge. */
	function once(fake: FakeGitHub, elsewhere: string) {
		const repo = fake.repo('octo/plans');
		const head = repo.commit(fake.head('octo/plans')!)!;
		expect(head.parents).toHaveLength(2);
		expect(head.parents[1]).toBe(elsewhere);
		expect(repo.commit(head.parents[0]!)!.message).toBe('one');
		expect(
			fake.history('octo/plans').filter((s) => repo.commit(s)!.parents.length === 2),
		).toHaveLength(1);
	}

	it('whose answer was lost is found on the next sync, not sent again', async () => {
		let patches = 0;
		let lose = true;
		const { r, fake, d, elsewhere } = await chained({
			fetch: (f) => async (input, init) => {
				const res = await f(input, init);
				const url =
					typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				// The merge commit's ref update (the third PATCH) lands; its answer never comes back.
				// From the merge commit's (the second PATCH) on, every answer is lost, its retries too.
				if (init?.method === 'PATCH' && url.includes('/git/refs/') && ++patches >= 2 && lose) {
					throw new TypeError('the answer was lost');
				}
				return res;
			},
		});
		expect((await d.c.sync()).kind).not.toBe('synced');
		lose = false;
		const head = fake.head('octo/plans');
		expect(await d.c.sync()).toMatchObject({ kind: 'synced', revision: head });
		expect(fake.head('octo/plans')).toBe(head);
		once(fake, elsewhere);
		expect(d.c.queue).toHaveLength(0);
		expect(remoteTexts(r)).toEqual(d.texts());
	});

	it('whose base the tab could not store is found after a reload, not sent again', async () => {
		const { r, fake, d, elsewhere } = await chained();
		const store = d.c.core.d.store as LocalStore;
		const dies = (): Promise<never> =>
			Promise.reject(new StorageFailure(storageError('server', 'the tab died')));
		(d.c.core as unknown as { d: object }).d = {
			...d.c.core.d,
			store: {
				...store,
				written: dies,
				setBase: store.setBase.bind(store),
				enqueue: store.enqueue.bind(store),
				dequeue: store.dequeue.bind(store),
				setConflict: store.setConflict.bind(store),
			},
		};
		expect((await d.c.sync()).kind).toBe('failed');
		const head = fake.head('octo/plans');
		const b = await d.reload();
		opened.push(b);
		expect(await b.c.sync()).toMatchObject({ kind: 'synced', revision: head });
		expect(fake.head('octo/plans')).toBe(head);
		once(fake, elsewhere);
		expect(b.c.queue).toHaveLength(0);
		expect(remoteTexts(r)).toEqual(b.texts());
	});
});

describe('M1: a push that needs a second merge', () => {
	it('answers synced when the queue went out', async () => {
		let online = false;
		const { fake, d, push } = await rig({ online: () => online });
		d.type('people.tji', '"QA"', '"Quality"');
		await d.c.save({ message: 'mine' });
		push({ 'plan.tjp': X8() });
		online = true;
		const first = fake.hold({ endpoint: 'updateRef' });
		const syncing = d.c.sync();
		await first.arrived;
		first.release();
		const second = fake.hold({ endpoint: 'updateRef' });
		await second.arrived;
		push({ 'more.tji': PLAN['more.tji'].replace('1d', '2d') });
		second.release();
		expect(await syncing).toMatchObject({ kind: 'synced' });
		expect(d.c.queue).toHaveLength(0);
	});
});

describe('M2: the base has a summary', () => {
	const judge: Judge = (f) => {
		const days = (t: string) => Number(/task x[^}]*effort (\d)d/.exec(t)?.[1] ?? 1);
		return { tasks: [task('x', 3, 480 * days(f['plan.tjp'] ?? ''))] };
	};

	it('on open and after a pull, so the message names what moved', async () => {
		const { d, push } = await rig({ judge });
		await d.c.sync();
		expect(d.c.core.base.summary).not.toBeNull();
		push({ 'plan.tjp': X8() });
		await d.c.sync();
		expect(d.c.core.base.summary?.tasks.get('x')?.end).toBe(480 * 8);
		d.type('plan.tjp', 'effort 8d', 'effort 9d');
		expect((await d.c.draft())?.message.subject).toMatch(/^End 'x' 8 hours later; change the /);
	});
});
