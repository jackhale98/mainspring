// SPDX-License-Identifier: GPL-2.0-or-later
// Looking, saving and waiting for a plan in OneDrive or Dropbox (cloud-flow.ts; phase-5.md "How the sync
// works" and "What the person sees"), on a fake service that keeps files (cloud-testing.ts).
// Over 400 lines: one test per state and rule, on one rig.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageFailure, storageError } from '../storage/types';
import { FakeCloud } from './cloud-testing';
import { LATE_MS, MAIN_AGAIN_MS } from './cloud-flow';
import { engineMessage, type Device, type DeviceOptions, type Judge } from './sync-testing';
import type { SyncStatus } from './types';

const task = (n: string, d: number) => `task ${n} "${n}" {\n  effort ${d}d\n  allocate dev\n}\n`;
const HEAD = 'project demo "Demo" 2027-01-04 +3m\nresource dev "Dev"\n';
const PLAN = {
	'plan.tjp': `${HEAD}${task('x', 1)}${task('t', 2)}include "more.tji"\n`,
	'more.tji': task('m', 3),
};
const MAIN = 'plan.tjp';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
	vi.useRealTimers();
});

async function rig(o: DeviceOptions & { files?: Record<string, string>; auto?: boolean } = {}) {
	const cloud = new FakeCloud(o.files ?? PLAN);
	const time = { now: 1_000_000 };
	const { p, d } = await cloud.device('me', { now: () => time.now, ...o });
	opened.push(d);
	if (o.auto === false) d.c.setAutoSave(false);
	const flow = d.c.core.cloud!;
	const seen: SyncStatus[] = [];
	d.c.onStatus((s) => seen.push(s));
	seen.length = 0;
	const edit = (from: number, to: number, file = MAIN) => {
		d.type(file, `effort ${from}d`, `effort ${to}d`);
		d.c.core.recount();
	};
	const status = () => d.c.status;
	return { cloud, time, p, d, flow, seen, edit, status };
}

/** An effort from 900 on is an error. */
const bad: Judge = (f) => ({
	messages: Object.values(f)
		.join('')
		.split('\n')
		.filter((l) => /effort 9\d\dd/.test(l))
		.map(() => engineMessage('error', 'too_much')),
});

describe('saving', () => {
	it('writes the changed files on the base, the texts stored before the first byte', async () => {
		const { cloud, p, d, edit, status } = await rig();
		edit(1, 5);
		let stored: unknown;
		p.before = async (call) => {
			if (!call.startsWith('list')) return;
			const s = (await d.store.open(d.c.core.d.id))!;
			stored ??= [s.files.get(MAIN), [...s.base!.sending!]];
		};
		expect(await d.c.save()).toMatchObject({ kind: 'synced', pushed: 1, pulled: false });
		const text = PLAN[MAIN].replace('1d', '5d');
		expect(stored).toEqual([text, [[MAIN, [text]]]]);
		expect(p.calls).toEqual(['list', 'put plan.tjp']);
		expect(cloud.texts()[MAIN]).toBe(text);
		expect(d.c.core.base.sending).toBeNull();
		expect((await d.store.open(d.c.core.d.id))!.base!.sending ?? null).toBeNull();
		expect(status()).toMatchObject({ kind: 'saved', revision: cloud.revision() });
	});

	it('sends nothing when the browser did not keep the text', async () => {
		const { p, d, edit, status } = await rig();
		edit(1, 5);
		vi.spyOn(d.c.core.d, 'flush').mockResolvedValue(false);
		expect((await d.c.save()).kind).toBe('failed');
		expect(p.calls).toEqual([]);
		expect(status()).toMatchObject({ kind: 'failed', where: 'store' });
	});

	it('sends by itself what a browser that refused once keeps again', async () => {
		const { cloud, d, flow, edit, status } = await rig();
		edit(1, 5);
		const { core } = d.c;
		const refused = vi.spyOn(core, 'flushed').mockImplementation(() => {
			core.storeFailure = storageError('quota', 'full');
			return Promise.resolve(false);
		});
		expect((await flow.saveItself()).kind).toBe('failed');
		refused.mockRestore();
		expect(await flow.check()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(cloud.texts()).toEqual(d.texts());
		expect(status().kind).toBe('saved');
	});

	it('reads, merges and goes on when the files moved', async () => {
		const { cloud, d, edit, status } = await rig();
		edit(1, 5);
		cloud.put(MAIN, PLAN[MAIN].replace('2d', '7d'));
		expect(await d.c.save()).toMatchObject({ kind: 'synced', pushed: 1, pulled: true });
		expect(cloud.texts()[MAIN]).toBe(PLAN[MAIN].replace('1d', '5d').replace('2d', '7d'));
		expect(status().kind).toBe('saved');
	});

	it('waits after four rounds of files that keep moving', async () => {
		const { cloud, p, d, edit, status } = await rig();
		edit(1, 5);
		let n = 10;
		p.before = (call) => {
			if (call === 'put plan.tjp') cloud.put('more.tji', task('m', n++));
			if (call === 'put plan.tjp') cloud.put(MAIN, `${cloud.texts()[MAIN]!}# ${n}\n`);
		};
		expect(await d.c.save()).toMatchObject({ kind: 'queued', writes: 1, why: 'retrying' });
		expect(p.calls.filter((c) => c === 'put plan.tjp')).toHaveLength(4);
		expect(status().kind).toBe('queued');
	});

	it('finishes a write that was cut off after its first file', async () => {
		const { cloud, p, d, edit, status } = await rig();
		edit(1, 5);
		edit(3, 6, 'more.tji');
		p.fault = { kind: 'cut', at: 1 };
		expect(await d.c.save()).toMatchObject({ kind: 'queued', writes: 2 });
		expect(cloud.uploads.map((u) => u.path)).toEqual(['more.tji']);
		expect(await d.c.sync()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(cloud.uploads.map((u) => u.path)).toEqual(['more.tji', MAIN]);
		expect(cloud.texts()).toEqual(d.texts());
		expect(status().kind).toBe('saved');
	});

	it('knows its own text after a lost answer, also from its store, with more typed since', async () => {
		const { p, d, cloud, edit } = await rig();
		edit(1, 5);
		p.fault = { kind: 'lost', at: 0 };
		await d.c.save();
		edit(5, 6);
		const again = await d.reload();
		opened.push(again);
		expect(again.c.conflict).toBeNull();
		expect(await again.c.sync()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(cloud.texts()[MAIN]).toContain('effort 6d');
		expect(again.c.status.kind).toBe('saved');
	});

	it('knows an upload that arrives after a later one was tried: every text counts', async () => {
		const { p, d, cloud, edit } = await rig();
		edit(1, 5);
		p.fault = { kind: 'late', at: 0 };
		await d.c.save();
		edit(5, 6);
		p.fault = { kind: 'cut', at: 0 };
		await d.c.save();
		edit(6, 7);
		expect(cloud.arrive()).toBe(1);
		expect(await d.c.sync()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(d.c.conflict).toBeNull();
		expect(cloud.texts()[MAIN]).toContain('effort 7d');
	});

	it('is not `saved` while an answer is missing, even when the edit was taken back', async () => {
		const { p, d, cloud, edit, status } = await rig();
		edit(1, 5);
		p.fault = { kind: 'late', at: 0 };
		await d.c.save();
		edit(5, 1);
		expect(status()).toMatchObject({ kind: 'queued', writes: 1 });
		await d.c.sync();
		expect(status().kind).toBe('saved');
		// It arrives now: ours, so the text here stays and goes out.
		cloud.arrive();
		await d.c.sync();
		expect(cloud.texts()[MAIN]).toBe(PLAN[MAIN]);
		expect(status().kind).toBe('saved');
	});

	it('forgets old texts once no upload can arrive any more', async () => {
		const { p, d, time, edit } = await rig();
		edit(1, 5);
		p.fault = { kind: 'cut', at: 0 };
		await d.c.save();
		edit(5, 1);
		await d.c.sync();
		expect(d.c.core.base.sending).toBeTruthy();
		time.now += LATE_MS + 1;
		await d.c.sync();
		expect(d.c.core.base.sending).toBeNull();
	});
});

describe('what arrived, though its answer did not', () => {
	/** Two devices on one plan; the answer to a's first save is lost, and a is offline then. */
	async function two(network: 'offline' | 'dead' = 'offline') {
		const cloud = new FakeCloud(PLAN);
		const time = { now: 1_000_000 };
		const a = await cloud.device('a', { now: () => time.now });
		const b = await cloud.device('b', { now: () => time.now });
		opened.push(a.d, b.d);
		const type = ({ d }: typeof a, from: number, to: number) => {
			d.type(MAIN, `effort ${from}d`, `effort ${to}d`);
			d.c.core.recount();
		};
		type(a, 1, 5);
		a.p.fault = { kind: 'lost', at: 0 };
		await a.d.c.core.cloud!.saveItself();
		a.p[network] = true;
		const efforts = () => cloud.texts()[MAIN]!.match(/effort \d+d/g);
		return { cloud, time, a, b, type, efforts };
	}

	it('is known after any number of saves on a dead network, which sent nothing', async () => {
		const { a, type, efforts, time } = await two('dead');
		for (let v = 100; v < 120; v++) {
			type(a, v === 100 ? 5 : v - 1, v);
			time.now += 10_000;
			await a.d.c.core.cloud!.saveItself();
		}
		expect(a.d.c.core.base.sending!.get(MAIN)).toHaveLength(1);
		a.p.dead = false;
		expect(await a.d.c.sync()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(efforts()).toEqual(['effort 119d', 'effort 2d']);
	});

	it('is known under what someone else built on it: more typing is no conflict with oneself', async () => {
		const { a, b, type, efforts } = await two();
		type(a, 5, 6);
		await b.d.c.sync();
		type(b, 2, 7);
		await b.d.c.save();
		a.p.offline = false;
		expect(await a.d.c.sync()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(efforts()).toEqual(['effort 6d', 'effort 7d']);
	});

	it('is known there too when it was undone here: the undo goes out', async () => {
		const { a, b, type, efforts } = await two();
		type(a, 5, 1);
		await b.d.c.sync();
		type(b, 2, 7);
		await b.d.c.save();
		a.p.offline = false;
		await a.d.c.sync();
		expect(efforts()).toEqual(['effort 1d', 'effort 7d']);
	});

	it('is a conflict, not a loss, where someone typed over it and it was undone here', async () => {
		const { a, b, type } = await two();
		type(a, 5, 1);
		await b.d.c.sync();
		type(b, 5, 9);
		await b.d.c.save();
		a.p.offline = false;
		expect((await a.d.c.sync()).kind).toBe('conflict');
		const [c] = a.d.c.conflict!.merge.conflicts;
		expect([c!.ours, c!.theirs]).toEqual(['effort 1d', 'effort 9d']);
	});

	it('is known after the page closed under the upload', async () => {
		const { cloud, p, d, edit } = await rig();
		edit(1, 5);
		p.landsWhenClosed = true;
		p.before = async (call) => {
			if (!call.startsWith('put')) return;
			await d.c.core.d.flush();
			d.dispose();
		};
		await d.c.save();
		p.before = null;
		expect(cloud.texts()[MAIN]).toContain('effort 5d');
		const again = await d.reload();
		opened.push(again);
		again.type(MAIN, 'effort 5d', 'effort 6d');
		expect(await again.c.sync()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(cloud.texts()[MAIN]).toContain('effort 6d');
	});

	it('someone put the text from before it back: that is his change, and it is taken', async () => {
		const { cloud, a, b, type, efforts } = await two();
		await b.d.c.sync();
		type(b, 5, 1);
		await b.d.c.save();
		expect(cloud.texts()[MAIN]).toBe(PLAN[MAIN]);
		a.p.offline = false;
		expect(await a.d.c.sync()).toMatchObject({ kind: 'synced', pulled: true });
		expect(efforts()).toEqual(['effort 1d', 'effort 2d']);
		expect(a.d.texts()).toEqual(cloud.texts());
	});

	it('without a history it cannot be told from a save that never arrived, and goes again', async () => {
		const { cloud, a, b, type, efforts } = await two();
		await b.d.c.sync();
		type(b, 5, 1);
		await b.d.c.save();
		cloud.keeps = 0;
		a.p.offline = false;
		expect(await a.d.c.sync()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(efforts()).toEqual(['effort 5d', 'effort 2d']);
	});

	it('a history that ends before it finds nothing: a question, not a loss', async () => {
		const { cloud, a, b, type } = await two();
		type(a, 5, 6);
		await b.d.c.sync();
		type(b, 5, 9);
		await b.d.c.save();
		cloud.keeps = 1;
		a.p.offline = false;
		expect((await a.d.c.sync()).kind).toBe('conflict');
		expect(a.d.c.conflict!.merge.conflicts[0]).toMatchObject({ base: 'effort 1d' });
	});

	it.each([Infinity, 1, 0])(
		'a deletion undone here is not taken from there: %s versions kept',
		async (keeps) => {
			const cloud = new FakeCloud(PLAN);
			const [a, b] = [await cloud.device('a'), await cloud.device('b')];
			opened.push(a.d, b.d);
			const swap = (x: typeof a, from: string, to: string) => {
				x.d.type(MAIN, from, to);
				x.d.c.core.recount();
			};
			swap(a, task('x', 1), '');
			a.p.fault = { kind: 'lost', at: 0 };
			await a.d.c.core.cloud!.saveItself();
			a.p.offline = true;
			swap(a, task('t', 2), task('x', 1) + task('t', 2));
			await b.d.c.sync();
			swap(b, 'effort 2d', 'effort 8d');
			await b.d.c.save();
			cloud.keeps = keeps;
			a.p.offline = false;
			expect(await a.d.c.sync()).toMatchObject({ kind: 'synced', pushed: 1 });
			expect(cloud.texts()[MAIN]).toBe(PLAN[MAIN].replace('2d', '8d'));
			expect(a.d.texts()).toEqual(cloud.texts());
		},
	);

	it('a file that is gone with its history does not stop the others', async () => {
		const { cloud, p, d, edit } = await rig();
		edit(3, 5, 'more.tji');
		p.fault = { kind: 'lost', at: 0 };
		await d.c.save();
		cloud.files.delete('more.tji');
		vi.spyOn(p, 'held').mockRejectedValue(new StorageFailure(storageError('not-found', 'gone')));
		edit(1, 6);
		await d.c.sync();
		expect(cloud.texts()[MAIN]).toContain('effort 6d');
	});

	it.each(['offline', 'busy'] as const)(
		'%s as the history is asked: the look fails, nothing is merged',
		async (how) => {
			const { a, b, type, time, efforts } = await two();
			type(a, 5, 6);
			await b.d.c.sync();
			type(b, 2, 7);
			await b.d.c.save();
			a.p.offline = false;
			const was = [a.d.texts(), a.d.c.core.base];
			a.p.before = (call) => {
				if (!call.startsWith('held')) return;
				if (how === 'busy') a.p.busy = 20_000;
				else a.p.offline = true;
			};
			expect(await a.d.c.sync()).toMatchObject({ kind: 'queued', writes: 1 });
			expect([a.d.texts(), a.d.c.core.base]).toEqual(was);
			a.p.before = null;
			a.p.offline = false;
			time.now += 20_000;
			await a.d.c.sync();
			expect(efforts()).toEqual(['effort 6d', 'effort 7d']);
		},
	);

	it('is not asked for without need: no lost answer, no question', async () => {
		const { a, b, type } = await two();
		await b.d.c.sync();
		type(b, 2, 7);
		await b.d.c.save();
		a.p.offline = false;
		await a.d.c.sync();
		type(b, 7, 8);
		await b.d.c.save();
		await a.d.c.sync();
		// Once, by the device whose answer was lost, and never by the other.
		expect(a.p.calls.filter((c) => c.startsWith('held'))).toHaveLength(1);
		expect(b.p.calls.filter((c) => c.startsWith('held'))).toEqual([]);
	});

	it.each(['one file', 'the main file and another'])(
		'nor when a colleague saved first, which is a clear answer for the main file: %s',
		async (what) => {
			const { cloud, p, d, edit } = await rig();
			edit(1, 5);
			if (what !== 'one file') edit(3, 6, 'more.tji');
			cloud.put(MAIN, PLAN[MAIN].replace('2d', '9d'), 'colleague');
			expect((await d.c.save()).kind).toBe('synced');
			expect(p.calls.filter((c) => c === `held ${MAIN}`)).toEqual([]);
			if (what === 'one file') expect(p.calls.join()).not.toContain('held');
			expect(d.c.core.base.sending ?? null).toBeNull();
		},
	);

	it('arrives between the reading and the question: the plan is read again', async () => {
		const { cloud, p, d, edit, time, flow } = await rig();
		edit(1, 5);
		p.fault = { kind: 'late', at: 0 };
		await flow.saveItself();
		edit(5, 6);
		cloud.put('more.tji', task('m', 9), 'colleague');
		p.before = (call) => {
			if (call.startsWith('held')) cloud.arrive();
		};
		await d.c.sync();
		expect(d.c.conflict).toBeNull();
		expect(d.texts()[MAIN]).toContain('effort 6d');
		p.before = null;
		time.now += 30_000;
		await d.c.sync();
		expect(cloud.texts()[MAIN]).toContain('effort 6d');
		expect(d.texts()).toEqual(cloud.texts());
	});
});

describe('waiting', () => {
	it('offline: the changes are queued in files, and go when online', async () => {
		const { cloud, p, d, edit, status } = await rig();
		p.offline = true;
		edit(1, 5);
		edit(3, 6, 'more.tji');
		expect(await d.c.sync()).toEqual({ kind: 'queued', writes: 2, why: 'offline' });
		expect(status()).toMatchObject({ kind: 'queued', writes: 2, why: 'offline' });
		expect(p.calls).toEqual([]);
		p.offline = false;
		await d.c.sync();
		expect(cloud.texts()).toEqual(d.texts());
		expect(status().kind).toBe('saved');
	});

	it('offline with nothing to send is quiet', async () => {
		const { p, d, seen, status } = await rig();
		p.offline = true;
		expect((await d.c.sync()).kind).toBe('synced');
		expect(seen).toEqual([]);
		expect(status().kind).toBe('saved');
	});

	it('busy: queued with the time the service named, no call before it, then by itself', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { cloud, time, p, d, flow, edit, status } = await rig();
		edit(1, 5);
		p.busy = 40_000;
		expect(await d.c.save()).toEqual({ kind: 'queued', writes: 1, why: 'retrying' });
		expect(status()).toMatchObject({ why: 'retrying', retryAt: time.now + 40_000 });
		const calls = p.calls.length;
		time.now += 39_000;
		await d.c.sync();
		await d.c.save();
		await flow.check();
		await flow.saveItself();
		expect(p.calls).toHaveLength(calls);
		expect(status().kind).toBe('queued');
		time.now += 1_000;
		await vi.advanceTimersByTimeAsync(40_000);
		vi.useRealTimers();
		await vi.waitFor(() => expect(status().kind).toBe('saved'));
		expect(cloud.texts()).toEqual(d.texts());
	});

	it.each([0, -1_000])('a wait of %d ms is no answer: the next look tries again', async (ms) => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { p, d, flow, edit, status } = await rig();
		edit(1, 5);
		let n = 0;
		p.before = () => {
			n++;
			throw new StorageFailure(storageError('rate-limited', 'x', ms));
		};
		await d.c.save();
		expect(status()).toMatchObject({ kind: 'queued', why: 'retrying', retryAt: null });
		n = 0;
		await vi.advanceTimersByTimeAsync(4_000);
		expect(n).toBe(0);
		p.before = null;
		await flow.check();
		expect(status().kind).toBe('saved');
	});

	it('a network that is back: the first look that works sends, however long it was away', async () => {
		const { cloud, p, d, flow, edit, status, time } = await rig();
		p.dead = true;
		edit(1, 5);
		await flow.saveItself();
		for (let i = 0; i < 20; i++) {
			time.now += 30_000;
			await flow.check();
		}
		expect(status()).toMatchObject({ kind: 'queued', writes: 1 });
		p.dead = false;
		await flow.check();
		expect(cloud.texts()).toEqual(d.texts());
		expect(status().kind).toBe('saved');
	});

	it('busy with nothing to send shows nothing', async () => {
		const { p, d, flow, seen, time } = await rig();
		p.busy = 40_000;
		expect((await flow.check()).kind).toBe('failed');
		expect(await flow.check()).toEqual({ kind: 'cancelled' });
		expect(p.calls).toEqual(['head']);
		time.now += 40_000;
		expect((await d.c.sync()).kind).toBe('synced');
		expect(seen).toEqual([]);
	});

	it('signed out: queued with no time, and Reconnect sends', async () => {
		const { cloud, p, d, edit, status } = await rig();
		p.signedOut = true;
		edit(1, 5);
		expect((await d.c.save()).kind).toBe('queued');
		expect(status()).toMatchObject({ kind: 'queued', why: 'needs-access', retryAt: null });
		p.signedOut = false;
		await d.c.reconnect();
		expect(cloud.texts()).toEqual(d.texts());
		expect(status().kind).toBe('saved');
	});

	it('signed out with nothing to send asks for the sign-in', async () => {
		const { p, d, status } = await rig();
		p.signedOut = true;
		await d.c.sync();
		expect(status()).toEqual({ kind: 'needs-access', access: 'signed-out' });
		p.signedOut = false;
		await d.c.core.cloud!.check();
		expect(status().kind).toBe('saved');
	});

	it('no permission: it says so, and does not try again by itself', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { p, d, edit, status } = await rig();
		p.denied = 'write';
		edit(1, 5);
		expect(await d.c.save()).toEqual({ kind: 'needs-access', access: 'denied' });
		expect(status()).toEqual({ kind: 'needs-access', access: 'denied' });
		// The save that typing asked for tries once; after that nothing does.
		await vi.advanceTimersByTimeAsync(5_000);
		await d.c.core.cloud!.check();
		const calls = p.calls.filter((c) => c.startsWith('put')).length;
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		await d.c.core.cloud!.check();
		expect(p.calls.filter((c) => c.startsWith('put'))).toHaveLength(calls);
		expect(status()).toEqual({ kind: 'needs-access', access: 'denied' });
	});

	it('no permission after it had waited: tried once, not at every look', async () => {
		const { p, flow, edit, status } = await rig();
		edit(1, 5);
		p.offline = true;
		await flow.saveItself();
		p.offline = false;
		p.denied = 'write';
		p.calls.length = 0;
		for (let i = 0; i < 4; i++) await flow.check();
		expect(p.calls.filter((c) => c.startsWith('put'))).toHaveLength(1);
		expect(status()).toEqual({ kind: 'needs-access', access: 'denied' });
	});

	it('a full storage is a failure, and the next save that works ends it', async () => {
		const { p, d, flow, edit, status } = await rig();
		edit(1, 5);
		p.refuse = 'quota';
		expect((await d.c.save()).kind).toBe('failed');
		expect(status()).toMatchObject({ kind: 'failed', where: 'provider' });
		// A look that works does not hide it: the changes are still not sent.
		await flow.check();
		expect(status().kind).toBe('failed');
		p.refuse = null;
		await d.c.save();
		expect(status().kind).toBe('saved');
	});

	it('and so does taking the edit back: nothing is left to send', async () => {
		const { p, d, flow, edit, status } = await rig();
		edit(1, 5);
		p.refuse = 'quota';
		await d.c.save();
		edit(5, 1);
		await flow.check();
		expect(status().kind).toBe('saved');
	});

	it('a browser that does not keep the plan is shown, also by a quiet look', async () => {
		const { p, d, flow, edit, status, time } = await rig();
		edit(1, 5);
		p.fault = { kind: 'cut', at: 0 };
		await d.c.save();
		edit(5, 1);
		await d.c.sync();
		time.now += LATE_MS + 1;
		const refuses = vi
			.spyOn(d.store, 'setBase')
			.mockRejectedValue(new StorageFailure(storageError('quota', 'x')));
		await flow.check();
		expect(status()).toMatchObject({ kind: 'failed', where: 'store' });
		refuses.mockRestore();
		await flow.check();
		expect(status().kind).toBe('saved');
	});
});

describe('looking', () => {
	it('a look that finds nothing asks once and shows nothing', async () => {
		const { p, d, flow, seen, edit } = await rig();
		expect((await flow.check()).kind).toBe('synced');
		expect(p.calls).toEqual(['head']);
		expect(seen).toEqual([]);
		// The same with changes, which it leaves to the save, and with a conflict on screen.
		edit(1, 5);
		seen.length = 0;
		await flow.check();
		expect(seen).toEqual([]);
		expect(p.calls).toEqual(['head', 'head']);
		expect(d.c.status.kind).toBe('changes');
	});

	it("takes other people's changes in, which are no undo step", async () => {
		const { cloud, d, flow, status } = await rig();
		cloud.put('more.tji', task('m', 9));
		expect(await flow.check()).toMatchObject({ kind: 'synced', pulled: true });
		expect(d.texts()['more.tji']).toBe(task('m', 9));
		expect(status().kind).toBe('saved');
		expect(d.history.canUndo).toBe(false);
	});

	it("Undo takes back one's own edit only, sends that, and Redo brings it back", async () => {
		const { cloud, d, flow, edit } = await rig();
		edit(1, 5);
		// Theirs: a line above mine, and another file.
		const theirs = `# From a colleague\n${PLAN[MAIN]}`;
		cloud.put(MAIN, theirs);
		cloud.put('more.tji', task('m', 9));
		await flow.saveItself();
		const both = theirs.replace('1d', '5d');
		expect(cloud.texts()[MAIN]).toBe(both);
		expect(d.history.undoItems()).toHaveLength(1);
		d.history.undo();
		expect(d.texts()).toMatchObject({ [MAIN]: theirs, 'more.tji': task('m', 9) });
		expect(d.history.canUndo).toBe(false);
		d.c.core.recount();
		await flow.saveItself();
		expect(cloud.texts()[MAIN]).toBe(theirs);
		d.history.redo();
		expect(d.texts()[MAIN]).toBe(both);
	});

	it('an edit given up for theirs in a conflict cannot be undone any more, one beside it can', async () => {
		const { cloud, d, edit } = await rig();
		edit(3, 6, 'more.tji');
		edit(1, 5);
		const theirs = PLAN[MAIN].replace('1d', '7d');
		cloud.put(MAIN, theirs);
		await d.c.sync();
		const { conflicts } = d.c.conflict!.merge;
		await d.c.resolve(conflicts.map((c) => ({ conflict: c.id, take: 'theirs' })));
		expect(d.texts()[MAIN]).toBe(theirs);
		expect(d.history.undoItems()).toHaveLength(1);
		d.history.undo();
		expect(d.texts()).toMatchObject({ [MAIN]: theirs, 'more.tji': PLAN['more.tji'] });
	});

	it('shows a conflict, is quiet about it afterwards, and sends what was chosen', async () => {
		const { cloud, p, d, flow, seen, edit, status } = await rig();
		edit(1, 5);
		cloud.put(MAIN, PLAN[MAIN].replace('1d', '6d'));
		expect(await d.c.sync()).toEqual({ kind: 'conflict', conflicts: 1 });
		expect(status()).toEqual({ kind: 'conflict', conflicts: 1 });
		seen.length = 0;
		const calls = p.calls.length;
		expect((await flow.check()).kind).toBe('conflict');
		expect((await flow.saveItself()).kind).toBe('conflict');
		expect(new Set(seen.map((s) => JSON.stringify(s))).size).toBeLessThanOrEqual(1);
		expect(p.calls.slice(calls)).toEqual(['head']);
		const { conflicts } = d.c.conflict!.merge;
		const o = await d.c.resolve(conflicts.map((c) => ({ conflict: c.id, take: 'ours' })));
		expect(o).toMatchObject({ kind: 'merged', commit: true });
		await flow.saveItself();
		expect(cloud.texts()[MAIN]).toContain('effort 5d');
		expect(status().kind).toBe('saved');
	});

	it('looks for a missing main file once more after 10 seconds, and then says it is gone', async () => {
		const { cloud, time, d, flow, edit, status } = await rig();
		cloud.files.delete(MAIN);
		expect((await flow.check()).kind).toBe('failed');
		expect(status().kind).toBe('saved');
		edit(1, 5);
		// Nothing is written meanwhile, and nothing is deleted here.
		await flow.saveItself();
		expect(cloud.uploads).toEqual([]);
		time.now += MAIN_AGAIN_MS;
		await d.c.sync();
		expect(status()).toMatchObject({ kind: 'failed', error: { kind: 'not-found' } });
		expect(d.texts()[MAIN]).toContain('effort 5d');
	});

	it.each(['with nothing to send', 'with an edit that waits'])(
		'an empty main file is a missing one: never taken in, %s',
		async (which) => {
			const { cloud, time, d, flow, edit, status } = await rig();
			if (which !== 'with nothing to send') edit(3, 6, 'more.tji');
			const here = d.texts();
			const before = status().kind;
			cloud.put(MAIN, '');
			await flow.saveItself();
			await flow.check();
			expect(status().kind).toBe(before);
			time.now += MAIN_AGAIN_MS;
			await d.c.sync();
			expect(status()).toMatchObject({ kind: 'failed', error: { kind: 'not-found' } });
			expect(d.texts()).toEqual(here);
			expect(cloud.uploads).toEqual([]);
			// Save puts it back.
			await d.c.save();
			expect(cloud.texts()).toEqual(here);
			expect(status().kind).toBe('saved');
		},
	);

	it('a main file that was empty from the start is one like the others', async () => {
		const { cloud, d, flow, status } = await rig({ files: { ...PLAN, [MAIN]: '' } });
		cloud.put('more.tji', task('m', 9));
		expect(await flow.check()).toMatchObject({ kind: 'synced', pulled: true });
		expect(d.texts()['more.tji']).toBe(task('m', 9));
		expect(status().kind).toBe('saved');
	});

	it('a name that clashes is a failure until it is gone again', async () => {
		const { cloud, p, d, flow, status } = await rig();
		cloud.put('More.tji', task('q', 4), 'colleague');
		await flow.check();
		expect(status().kind).toBe('failed');
		expect(d.c.clashes).toEqual(['More.tji']);
		// Nothing has changed: the files are not read again.
		p.calls.length = 0;
		await flow.check();
		expect(p.calls).toEqual(['head']);
		expect(status().kind).toBe('failed');
		cloud.files.delete('More.tji');
		await flow.check();
		expect(status().kind).toBe('saved');
		expect(d.c.clashes).toEqual([]);
	});

	it('an editor that deletes and renames as it saves is no failure', async () => {
		const { cloud, time, d, flow, seen, status } = await rig();
		cloud.files.delete(MAIN);
		await flow.check();
		cloud.put(MAIN, PLAN[MAIN].replace('1d', '9d'));
		time.now += MAIN_AGAIN_MS;
		await d.c.sync();
		expect(d.texts()[MAIN]).toContain('effort 9d');
		expect(status().kind).toBe('saved');
		expect(seen.some((s) => s.kind === 'failed')).toBe(false);
	});

	it('Save puts a plan back whose files are gone, and never over one that is there', async () => {
		const { cloud, time, d, status } = await rig();
		cloud.files.clear();
		await d.c.sync();
		time.now += MAIN_AGAIN_MS;
		await d.c.sync();
		expect(status().kind).toBe('failed');
		cloud.put('more.tji', task('m', 8));
		expect((await d.c.save()).kind).toBe('synced');
		expect(cloud.texts()).toEqual({ ...PLAN, 'more.tji': task('m', 8) });
		expect(status().kind).toBe('saved');
	});

	it('a plan put back in part is still lost: never the main file without what it includes', async () => {
		const { cloud, p, time, d, status } = await rig();
		cloud.files.clear();
		await d.c.sync();
		time.now += MAIN_AGAIN_MS;
		await d.c.sync();
		p.fault = { kind: 'cut', at: 1 };
		await d.c.save();
		expect(Object.keys(cloud.texts())).toEqual(['more.tji']);
		await d.c.sync();
		expect(status()).toMatchObject({ kind: 'failed', where: 'provider' });
		expect((await d.c.save()).kind).toBe('synced');
		expect(cloud.texts()).toEqual(PLAN);
	});

	it('a Save that is held puts nothing back: the loss stays known, and nothing goes by itself', async () => {
		const { cloud, time, d, flow, edit, status } = await rig({ judge: bad });
		cloud.files.delete(MAIN);
		await flow.check();
		time.now += MAIN_AGAIN_MS;
		await flow.check();
		edit(1, 901);
		const { base } = d.c.core;
		expect((await d.c.save()).kind).toBe('confirm');
		expect(d.c.core.base).toBe(base);
		edit(901, 5);
		await d.runner.checked(d.ws.snapshot().version);
		await flow.saveItself();
		await d.c.sync();
		expect(status()).toMatchObject({ kind: 'failed', error: { kind: 'not-found' } });
		expect(cloud.uploads).toEqual([]);
		expect((await d.c.save()).kind).toBe('synced');
		expect(cloud.texts()).toEqual(d.texts());
	});

	it('a plan that comes back after such a Save is merged as any other', async () => {
		const { cloud, time, d, flow, edit } = await rig({ judge: bad });
		cloud.files.delete(MAIN);
		await flow.check();
		time.now += MAIN_AGAIN_MS;
		await flow.check();
		edit(1, 901);
		await d.c.save();
		cloud.put(MAIN, PLAN[MAIN].replace('2d', '9d'), 'colleague');
		await flow.check();
		expect(d.c.conflict).toBeNull();
		expect(d.texts()[MAIN]!.match(/effort \d+d/g)).toEqual(['effort 901d', 'effort 9d']);
	});

	it.each(['missing', 'empty'])(
		'it is put back also when an upload of it had arrived before: %s',
		async (how) => {
			const { cloud, p, time, d, flow, edit } = await rig();
			edit(1, 5);
			p.fault = { kind: 'lost', at: 0 };
			await flow.saveItself();
			if (how === 'missing') cloud.files.delete(MAIN);
			else cloud.put(MAIN, '');
			await flow.check();
			time.now += MAIN_AGAIN_MS;
			await flow.check();
			expect((await d.c.save()).kind).toBe('synced');
			expect(cloud.texts()[MAIN]).toContain('effort 5d');
			expect(cloud.texts()).toEqual(d.texts());
		},
	);

	it('an upload that puts it back can arrive late, and is known then', async () => {
		const { cloud, p, time, d, flow, edit } = await rig();
		cloud.files.delete(MAIN);
		await flow.check();
		time.now += MAIN_AGAIN_MS;
		await flow.check();
		edit(1, 5);
		for (const kind of ['late', 'cut'] as const) {
			p.fault = { kind, at: 0 };
			expect((await d.c.save()).kind).toBe('failed');
			edit(kind === 'late' ? 5 : 6, kind === 'late' ? 6 : 7);
		}
		expect(cloud.arrive()).toBe(1);
		await d.c.sync();
		expect(d.c.conflict).toBeNull();
		expect(cloud.texts()[MAIN]).toContain('effort 7d');
	});

	it('is still lost after a conflict in another file, and is merged as it was when it comes back', async () => {
		const { cloud, time, d, flow, edit, status } = await rig();
		cloud.files.delete(MAIN);
		await flow.check();
		time.now += MAIN_AGAIN_MS;
		await flow.check();
		edit(1, 5);
		edit(3, 6, 'more.tji');
		cloud.put('more.tji', task('m', 9), 'colleague');
		expect((await d.c.save()).kind).toBe('conflict');
		await d.c.resolve(d.c.conflict!.merge.conflicts.map((x) => ({ conflict: x.id, take: 'ours' })));
		expect(status()).toMatchObject({ kind: 'failed', error: { kind: 'not-found' } });
		expect(await d.c.sync()).toMatchObject({ kind: 'failed' });
		const again = await d.reload();
		opened.push(again);
		cloud.put(MAIN, PLAN[MAIN].replace('2d', '7d'), 'colleague');
		await again.c.sync();
		expect(again.c.conflict).toBeNull();
		expect(cloud.texts()[MAIN]!.match(/effort \d+d/g)).toEqual(['effort 5d', 'effort 7d']);
		expect(cloud.texts()['more.tji']).toBe(task('m', 6));
	});

	it('the one answer to the question is enough to put it back', async () => {
		const { cloud, time, d, flow, edit, status } = await rig({ judge: bad });
		cloud.files.delete(MAIN);
		await flow.check();
		time.now += MAIN_AGAIN_MS;
		await flow.check();
		edit(1, 901);
		await d.c.save();
		expect((await d.c.save({ anyway: true })).kind).toBe('synced');
		expect(cloud.texts()).toEqual(d.texts());
		expect(status().kind).toBe('saved');
	});

	it('the whole folder gone is a failure', async () => {
		const { cloud, d, status } = await rig();
		cloud.gone = true;
		await d.c.sync();
		expect(status()).toMatchObject({ kind: 'failed', error: { kind: 'not-found' } });
	});
});

describe('what it holds back', () => {
	it('new errors are not sent by itself; Save asks, and anyway sends that version', async () => {
		const { cloud, p, d, flow, edit, status } = await rig({ judge: bad });
		edit(1, 901);
		expect(await flow.saveItself()).toMatchObject({ kind: 'blocked' });
		expect(status()).toEqual({ kind: 'blocked', errors: 1 });
		expect(p.calls).toEqual([]);
		// Not without the question first.
		const asked = await d.c.save({ anyway: true });
		expect(asked).toMatchObject({ kind: 'confirm', lossy: [] });
		expect(asked.kind === 'confirm' && asked.errors).toHaveLength(1);
		// Another version is another question.
		edit(901, 902);
		expect((await d.c.save({ anyway: true })).kind).toBe('confirm');
		expect(await d.c.save({ anyway: true })).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(cloud.texts()[MAIN]).toContain('effort 902d');
		expect(status().kind).toBe('saved');
	});

	it('goes by itself once the errors are fixed', async () => {
		const { flow, edit, status, cloud, d } = await rig({ judge: bad });
		edit(1, 901);
		await flow.saveItself();
		edit(901, 5);
		await d.runner.checked(d.ws.snapshot().version);
		expect(status()).toEqual({ kind: 'changes', files: 1 });
		await flow.saveItself();
		expect(cloud.texts()[MAIN]).toContain('effort 5d');
	});

	it('a plan that has errors at the service already still saves itself', async () => {
		const files = { ...PLAN, 'more.tji': task('m', 903) };
		const { cloud, flow, edit, status, d } = await rig({ judge: bad, files });
		edit(1, 5);
		expect((await flow.saveItself()).kind).toBe('synced');
		expect(cloud.texts()[MAIN]).toContain('effort 5d');
		const others = d.runner.others;
		edit(5, 6);
		await flow.saveItself();
		// Its errors are known from the check of what was saved.
		expect(d.runner.others).toBe(others);
		// One more error than there is held.
		edit(6, 904);
		expect((await flow.saveItself()).kind).toBe('blocked');
		expect(status()).toEqual({ kind: 'blocked', errors: 2 });
	});

	it('a merge with new errors is never sent, not even with anyway', async () => {
		const judge: Judge = (f) => {
			const t = f[MAIN]!;
			const clash = t.includes('effort 5d') && t.includes('effort 7d');
			return { messages: clash ? [engineMessage('error', 'clash')] : [] };
		};
		const { cloud, d, edit, status } = await rig({ judge });
		edit(1, 5);
		cloud.put(MAIN, PLAN[MAIN].replace('2d', '7d'));
		expect((await d.c.sync()).kind).toBe('blocked');
		expect(status()).toEqual({ kind: 'blocked', errors: 1 });
		expect((await d.c.save()).kind).toBe('blocked');
		expect((await d.c.save({ anyway: true })).kind).toBe('blocked');
		expect(cloud.uploads).toEqual([]);
		edit(5, 6);
		expect((await d.c.save()).kind).toBe('synced');
		expect(status().kind).toBe('saved');
	});

	it('text that was held stays so when the text at the service breaks too', async () => {
		// As TaskJuggler: the first error of a file is the only one.
		const judge: Judge = (f) =>
			/@@/.test(Object.values(f).join(''))
				? { ok: false, messages: [engineMessage('error', 'unexpctd_token')] }
				: {};
		const { cloud, d, flow, status } = await rig({ judge });
		d.type(MAIN, 'effort 1d', 'effort 1d @@mine');
		d.c.core.recount();
		expect((await flow.saveItself()).kind).toBe('blocked');
		cloud.put('more.tji', task('m', 3).replace('3d', '3d @@theirs'));
		expect((await d.c.sync()).kind).toBe('blocked');
		expect((await flow.saveItself()).kind).toBe('blocked');
		expect(status()).toEqual({ kind: 'blocked', errors: 1 });
		expect(cloud.uploads).toEqual([]);
	});

	it('what only a failure of the engine held goes once it works again', async () => {
		const { cloud, d, flow, edit, status } = await rig();
		const real = d.runner.checked.bind(d.runner);
		const fails = vi.spyOn(d.runner, 'checked').mockImplementation(async (v, s) => ({
			...(await real(v, s))!,
			ok: false,
			errors: [],
			record: null,
		}));
		edit(1, 5);
		expect((await flow.saveItself()).kind).toBe('blocked');
		await flow.check();
		expect(cloud.uploads).toEqual([]);
		fails.mockRestore();
		await d.runner.checked(d.ws.snapshot().version);
		expect(status().kind).toBe('changes');
		await flow.check();
		expect(cloud.texts()[MAIN]).toContain('effort 5d');
		expect(status().kind).toBe('saved');
	});

	it('new warnings do not hold it', async () => {
		const judge: Judge = (f) => ({
			messages: f[MAIN]!.includes('effort 5d') ? [engineMessage('warning', 'w')] : [],
		});
		const { flow, edit } = await rig({ judge });
		edit(1, 5);
		expect((await flow.saveItself()).kind).toBe('synced');
	});

	it('invalid bytes ask, and are never sent unasked', async () => {
		const { cloud, p, d, flow, edit, status } = await rig();
		const base = d.c.core.base;
		await d.c.core.setBase({ ...base, lossy: new Set([MAIN]) });
		edit(1, 5);
		expect((await flow.saveItself()).kind).toBe('confirm');
		expect((await d.c.sync()).kind).toBe('confirm');
		expect(cloud.uploads).toEqual([]);
		expect(status().kind).toBe('changes');
		// Asked by nobody yet: `anyway` alone does not send.
		expect((await d.c.save({ anyway: true })).kind).toBe('confirm');
		expect((await d.c.save({ anyway: true })).kind).toBe('synced');
		expect(p.calls.at(-1)).toBe('put plan.tjp');
	});
});

describe('the switch', () => {
	it('off: nothing goes by itself, a look still takes changes in, and Save sends', async () => {
		const { cloud, d, flow, edit, status } = await rig({ auto: false });
		expect(d.c.location).toMatchObject({ autoSave: false });
		edit(1, 5);
		cloud.put('more.tji', task('m', 9));
		expect(await flow.saveItself()).toEqual({ kind: 'cancelled' });
		await d.c.sync();
		await flow.check();
		expect(d.texts()['more.tji']).toBe(task('m', 9));
		expect(cloud.uploads).toEqual([]);
		expect(status()).toEqual({ kind: 'changes', files: 1 });
		await d.c.save();
		expect(status().kind).toBe('saved');
	});

	it('off: a save the person asked for still goes when it can', async () => {
		const { cloud, p, d, edit, status } = await rig({ auto: false });
		edit(1, 5);
		p.offline = true;
		await d.c.sync();
		expect(status().kind).toBe('changes');
		await d.c.save();
		expect(status().kind).toBe('queued');
		p.offline = false;
		await d.c.sync();
		expect(cloud.texts()).toEqual(d.texts());
	});

	it('turned off while changes wait by themselves: they do not go', async () => {
		const { cloud, p, d, edit, status } = await rig();
		edit(1, 5);
		p.offline = true;
		await d.c.sync();
		d.c.setAutoSave(false);
		expect(status().kind).toBe('changes');
		p.offline = false;
		await d.c.sync();
		expect(cloud.uploads).toEqual([]);
	});
});
