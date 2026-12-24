// SPDX-License-Identifier: GPL-2.0-or-later
// When a cloud plan looks and saves (cloud-timers.ts; the numbers of traits.ts), with fake time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudFlow } from './cloud-flow';
import { CloudTimers } from './cloud-timers';
import { FakeCloud } from './cloud-testing';
import type { Device } from './sync-testing';
import { IDLE_AFTER_MS, IDLE_CHECK_MS, SAVE_AFTER_MS, traitsOf } from './traits';
import type { SyncOutcome } from './types';

const EVERY = 30_000;
const NONE: SyncOutcome = { kind: 'synced', revision: 'r', pulled: false, pushed: 0 };

let timers: CloudTimers | null = null;
let device: Device | null = null;
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
afterEach(() => {
	timers?.dispose();
	device?.dispose();
	timers = device = null;
	vi.useRealTimers();
});

function makePage() {
	const doc = Object.assign(new EventTarget(), {
		visibilityState: 'visible' as DocumentVisibilityState,
	});
	const win = new EventTarget();
	const show = (v: DocumentVisibilityState) => {
		doc.visibilityState = v;
		doc.dispatchEvent(new Event('visibilitychange'));
	};
	return { page: { win, doc }, show, fire: (t: string) => win.dispatchEvent(new Event(t)) };
}

function rig(o: { random?: number; on?: boolean; check?: () => SyncOutcome; takes?: number } = {}) {
	const did = { check: [] as number[], save: [] as number[], sync: [] as number[] };
	const start = Date.now();
	const at = (list: number[], out: SyncOutcome) => {
		list.push(Date.now() - start);
		return new Promise<SyncOutcome>((f) => (o.takes ? setTimeout(() => f(out), o.takes) : f(out)));
	};
	const on = { itself: o.on ?? true };
	const flow = {
		check: () => at(did.check, o.check?.() ?? NONE),
		saveItself: () => at(did.save, NONE),
		sync: () => at(did.sync, NONE),
	} as unknown as CloudFlow;
	const p = makePage();
	timers = new CloudTimers({
		flow,
		page: p.page,
		traits: traitsOf('onedrive'),
		savesItself: () => on.itself,
		unsent: () => true,
		random: () => o.random ?? 0.5,
	});
	const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
	return { did, on, go, t: timers, ...p };
}

describe('saving by itself', () => {
	it('5 seconds after the last change', async () => {
		const { did, go, t } = rig();
		t.soon();
		await go(3_000);
		t.soon();
		await go(SAVE_AFTER_MS - 1);
		expect(did.save).toEqual([]);
		await go(1);
		expect(did.save).toEqual([8_000]);
		await go(20_000);
		expect(did.save).toHaveLength(1);
	});

	it('every minute while typing goes on', async () => {
		const { did, go, t } = rig();
		for (let i = 0; i < 125; i++) {
			t.soon();
			await go(1_000);
		}
		expect(did.save).toEqual([60_000, 120_000]);
	});

	it('at once when the page is hidden or left, and only when something waits', async () => {
		const { did, go, t, show, fire } = rig();
		show('hidden');
		expect(did.save).toEqual([]);
		show('visible');
		t.soon();
		await go(1_000);
		show('hidden');
		expect(did.save).toEqual([1_000]);
		show('visible');
		t.soon();
		fire('pagehide');
		expect(did.save).toHaveLength(2);
	});

	it('never with the switch off, nor after it was turned off or the plan closed', async () => {
		const { did, on, go, t, show } = rig({ on: false });
		t.soon();
		await go(10_000);
		on.itself = true;
		t.soon();
		t.hold();
		await go(10_000);
		t.soon();
		t.dispose();
		await go(10_000);
		show('hidden');
		expect(did.save).toEqual([]);
	});
});

describe("looking for other people's changes", () => {
	it('every 30 seconds while the page is in use', async () => {
		const { did, go, fire } = rig();
		for (let i = 0; i < 10; i++) {
			await go(10_000);
			fire('pointermove');
		}
		expect(did.check).toEqual([EVERY, 2 * EVERY, 3 * EVERY]);
	});

	it.each([
		[0, 27_000],
		[1, 33_000],
	])('up to a tenth earlier or later (random %d: %d ms)', async (random, ms) => {
		const { did, go } = rig({ random });
		await go(ms - 1);
		expect(did.check).toEqual([]);
		await go(1);
		expect(did.check).toEqual([ms]);
	});

	it('every 2 minutes after 5 without input, and at once when the person is back', async () => {
		const { did, go, fire } = rig();
		await go(IDLE_AFTER_MS);
		const n = did.check.length;
		expect(n).toBe(10);
		await go(IDLE_CHECK_MS - 1);
		expect(did.check).toHaveLength(n);
		await go(1);
		expect(did.check).toHaveLength(n + 1);
		await go(60_000);
		fire('keydown');
		await go(0);
		expect(did.check).toHaveLength(n + 2);
		await go(EVERY);
		expect(did.check).toHaveLength(n + 3);
	});

	it('never while the page is hidden; on return it syncs, then goes on', async () => {
		const { did, go, show } = rig();
		await go(10_000);
		show('hidden');
		await go(60 * 60_000);
		expect(did.check).toEqual([]);
		show('visible');
		expect(did.sync).toHaveLength(1);
		await go(EVERY - 1);
		expect(did.check).toEqual([]);
		await go(1);
		expect(did.check).toHaveLength(1);
	});

	it('goes on when the page was hidden and shown again while the sync of the last return ran', async () => {
		const { did, go, show } = rig({ takes: 3_000 });
		show('hidden');
		await go(60_000);
		show('visible');
		await go(1_000);
		show('hidden');
		await go(1_000);
		show('visible');
		await go(5 * EVERY);
		expect(did.check.length).toBeGreaterThanOrEqual(3);
	});

	it('syncs when online again and on focus', async () => {
		const { did, go, fire } = rig();
		fire('online');
		await go(0);
		fire('focus');
		expect(did.sync).toHaveLength(2);
	});

	it('saves what a merge left to send', async () => {
		const { did, go } = rig({ check: () => ({ ...NONE, kind: 'synced', pulled: true }) });
		await go(EVERY + SAVE_AFTER_MS);
		expect(did.save).toEqual([EVERY + SAVE_AFTER_MS]);
	});
});

describe('with a plan', () => {
	it('typing is saved 5 seconds later, and a change elsewhere comes in on the timer', async () => {
		const cloud = new FakeCloud({
			'plan.tjp':
				'project demo "Demo" 2027-01-04 +3m\nresource dev "Dev"\ntask x "x" {\n  effort 1d\n  allocate dev\n}\ntask t "t" {\n  effort 2d\n  allocate dev\n}\n',
		});
		const { page } = makePage();
		({ d: device } = await cloud.device('me', { page }));
		const d = device;
		d.type('plan.tjp', 'effort 1d', 'effort 5d');
		await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
		await vi.waitFor(() => expect(d.c.status.kind).toBe('saved'));
		expect(cloud.texts()['plan.tjp']).toContain('effort 5d');
		cloud.put('plan.tjp', cloud.texts()['plan.tjp']!.replace('2d', '7d'));
		await vi.advanceTimersByTimeAsync(EVERY * 1.1);
		await vi.waitFor(() => expect(d.texts()['plan.tjp']).toContain('effort 7d'));
		d.c.setAutoSave(false);
		d.type('plan.tjp', 'effort 5d', 'effort 6d');
		await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS * 3);
		expect(d.c.status.kind).toBe('changes');
		d.c.setAutoSave(true);
		await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
		await vi.waitFor(() => expect(cloud.texts()['plan.tjp']).toContain('effort 6d'));
	});
});
