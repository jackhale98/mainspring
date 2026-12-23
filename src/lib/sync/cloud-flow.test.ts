// SPDX-License-Identifier: GPL-2.0-or-later
// Looking, saving and waiting for a plan in OneDrive or Dropbox (cloud-flow.ts; phase-5.md "How the sync
// works" and "What the person sees"), on a fake service that keeps files (cloud-testing.ts).
// Over 400 lines: one test per state and rule, on one rig.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeCloud } from './cloud-testing';
import { LATE_MS, MAIN_AGAIN_MS } from './cloud-flow';
import { fingerprint } from './sending';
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

describe('saving', () => {
	it('writes the changed files on the base, the fingerprints stored before the first byte', async () => {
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
		expect(stored).toEqual([text, [[MAIN, [await fingerprint(text)]]]]);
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

	it('knows an upload that arrives after a later one was tried: every fingerprint counts', async () => {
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

	it('forgets old fingerprints once no upload can arrive any more', async () => {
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

	it("takes other people's changes in as one undo step with the service's name", async () => {
		const { cloud, d, flow, status } = await rig();
		cloud.put('more.tji', task('m', 9));
		expect(await flow.check()).toMatchObject({ kind: 'synced', pulled: true });
		expect(d.texts()['more.tji']).toBe(task('m', 9));
		expect(status().kind).toBe('saved');
		expect(flow.label(false)).toBe('Took changes from OneDrive');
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

	it('the whole folder gone is a failure', async () => {
		const { cloud, d, status } = await rig();
		cloud.gone = true;
		await d.c.sync();
		expect(status()).toMatchObject({ kind: 'failed', error: { kind: 'not-found' } });
	});
});

describe('what it holds back', () => {
	const bad: Judge = (f) => ({
		messages: Object.values(f)
			.join('')
			.split('\n')
			.filter((l) => /effort 9\d\dd/.test(l))
			.map(() => engineMessage('error', 'too_much')),
	});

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
