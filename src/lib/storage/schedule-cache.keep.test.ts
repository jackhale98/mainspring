// SPDX-License-Identifier: GPL-2.0-or-later
// The last-schedule cache's lookups and writer (ADR-0015 #7 to #9; schedule-cache.ts `lookup`,
// `keep`, `drop`) on fake-indexeddb, with a real schedule runner on a fake engine client: what is
// written and when (2 s after the last eligible record, in an idle task, not while a run is open,
// never a cached record or an older one, a sample's text as opened only), `ranFrom` and `clock`,
// the identity and day rules on reopen (A2, A3), the quota rules (A8), drop, the timeout and
// errors as misses. (Over 400 lines: every case runs on one rig of runner, client and database;
// schedule-cache.test.ts has the pure rules.)
import { IDBDatabase, IDBFactory, IDBObjectStore as FDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleRequest, ScheduleResult } from '../../engine/protocol';
import { createScheduleRunner, type ScheduleRunner } from '../workspace/schedule-runner';
import { FakeEngineClient, flush, message, result } from '../workspace/testing/fake-engine-client';
import { IdleQueue } from '../workspace/testing/idle-queue';
import { applyEdit, PLAN, TASKS, typeInto } from '../workspace/testing/runner-fixture';
import { createWorkspace, scheduleRequestOf, type Workspace } from '../workspace/workspace';
import {
	createScheduleCache,
	textKey,
	LOOKUP_TIMEOUT_MS,
	WRITE_DELAY_MS,
	type CacheIdentity,
	type CachedSchedule,
	type CacheKey,
	type ScheduleCache,
	type ScheduleCacheOptions,
} from './schedule-cache';
import { OPEN_TIMEOUT_MS, ScheduleDb } from './schedule-cache-db';

const ID: CacheIdentity = { build: '3f2a91bc-202612171402', host: 'Mozilla/5.0 Test' };
const PLAN_ID: CacheKey = '2f0b8a14-6f7e-4c52-9a51-1f0e4b8b1c11';
const T0 = Date.parse('2026-12-17T09:30:00Z');

let factory: IDBFactory;
let ws: Workspace;
let client: FakeEngineClient;
let idle: IdleQueue;
/** The runner's own clock (`Timers.now`), apart from the wall clock. */
let clock: number;
let runner: ScheduleRunner;
let stops: Array<() => void>;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
	vi.setSystemTime(T0);
	process.env.TZ = 'UTC';
	factory = new IDBFactory();
	ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } });
	client = new FakeEngineClient();
	idle = new IdleQueue();
	clock = 0;
	stops = [];
});

afterEach(() => {
	for (const s of stops) s();
	runner?.dispose();
	vi.restoreAllMocks();
	vi.useRealTimers();
	delete process.env.TZ;
});

function cacheOf(o: ScheduleCacheOptions = {}): ScheduleCache {
	return createScheduleCache({ factory, identity: ID, ...o });
}

function start(first?: (r: ScheduleRequest) => Promise<ScheduleResult | null>): ScheduleRunner {
	runner = createScheduleRunner({
		workspace: ws,
		client,
		timers: { ...idle.timers, now: () => clock },
		...(first && { first }),
	});
	return runner;
}

function keep(cache: ScheduleCache, key: CacheKey = PLAN_ID): void {
	stops.push(cache.keep(key, ws, runner));
}

const realTimeout = globalThis.setTimeout;

/** Real-time work (IndexedDB, Web Crypto) gets to run; fake timers stay where they are. */
async function settle(ms = 30): Promise<void> {
	await new Promise((r) => realTimeout(r, ms));
}

/** Reads until `ok` holds (or 3 s of real time passed), and returns what it read last. */
async function eventually<T>(read: () => Promise<T>, ok: (t: T) => boolean): Promise<T> {
	const end = performance.now() + 3000;
	for (;;) {
		const v = await read();
		if (ok(v) || performance.now() > end) return v;
		await settle(5);
	}
}

const stored = (key: CacheKey = PLAN_ID) => eventually(() => raw(key), Boolean);

/** Delivers `revision` and shows it. */
async function deliver(revision: number, over: Partial<ScheduleResult> = {}): Promise<void> {
	client.done(revision, { tasks: TASKS, ...over });
	await flush();
	idle.run();
}

/** Lets a waiting write run: its delay, its idle task, its database work. */
async function writeDue(): Promise<void> {
	vi.advanceTimersByTime(WRITE_DELAY_MS);
	// The idle task: a zero timeout here (no requestIdleCallback in Node), which fake timers run 1 ms on.
	vi.advanceTimersByTime(1);
	await settle();
}

async function raw(key: CacheKey = PLAN_ID): Promise<CachedSchedule | undefined> {
	return (await new ScheduleDb(factory).get(key)) as CachedSchedule | undefined;
}

const requestNow = (): ScheduleRequest => scheduleRequestOf(ws, 99);

describe('keep: what is written, and when (ADR-0015 #9)', () => {
	it("writes the engine's record 2 s after it is shown, and a lookup of that text returns it", async () => {
		const cache = cacheOf();
		start();
		keep(cache);
		clock = 250;
		await deliver(1, { messages: [message('warning', 7)] });
		vi.advanceTimersByTime(WRITE_DELAY_MS - 1);
		await settle();
		expect(await raw()).toBeUndefined();
		await writeDue();
		const e = await stored();
		expect(e).toMatchObject({ v: 1, ...ID, clock: false });
		expect(e?.text).toBe(await textKey(requestNow()));
		// The engine's result as it came, revision and timings included.
		expect(e?.result).toEqual(runner.state.latest?.result);
		const got = lookup(cache, requestNow());
		expect(await got).toEqual(runner.state.latest?.result);
	});

	it('writes results that are not ok too: the engine answered that text', async () => {
		const cache = cacheOf();
		start();
		keep(cache);
		await deliver(1, { ok: false, messages: [message('error', 7)] });
		await writeDue();
		expect((await stored())?.result.ok).toBe(false);
	});

	it('replaces a waiting write with a newer eligible record', async () => {
		const cache = cacheOf();
		start();
		keep(cache);
		await deliver(1);
		vi.advanceTimersByTime(WRITE_DELAY_MS / 2);
		applyEdit(ws, 'setAttr', 'effort 2d', 'effort 3d');
		await deliver(2);
		vi.advanceTimersByTime(WRITE_DELAY_MS / 2);
		await settle();
		expect(await raw()).toBeUndefined();
		await writeDue();
		expect((await stored())?.result.revision).toBe(2);
		expect((await raw())?.text).toBe(await textKey(requestNow()));
	});

	it('writes nothing while a run is open, nor once the text moved on', async () => {
		const cache = cacheOf();
		start();
		keep(cache);
		await deliver(1);
		typeInto(ws, '# more\n');
		await writeDue();
		expect(runner.state.pending).toBe(true);
		expect(await raw()).toBeUndefined();
		await deliver(2);
		await writeDue();
		expect((await stored())?.result.revision).toBe(2);
	});

	it('never writes a cached record, nor an older one (latest false)', async () => {
		const cache = cacheOf();
		start(() => Promise.resolve(result(41, { tasks: TASKS })));
		keep(cache);
		await flush();
		idle.run();
		expect(runner.state.latest?.cached).toBe(true);
		await writeDue();
		expect(await raw()).toBeUndefined();
		// An edit while the next run is out: its older result arrives with latest false.
		applyEdit(ws, 'setAttr', 'effort 2d', 'effort 3d');
		applyEdit(ws, 'setAttr', 'effort 3d', 'effort 4d');
		await deliver(2);
		expect(runner.state.latest).toMatchObject({ revision: 2, latest: false });
		await writeDue();
		expect(await raw()).toBeUndefined();
		await deliver(3);
		await writeDue();
		expect((await stored())?.result.revision).toBe(3);
	});

	it("writes a sample's text as it opened only (version 0)", async () => {
		const cache = cacheOf();
		start();
		keep(cache, 'sample:poc-sample');
		const opened = await textKey(requestNow());
		await deliver(1);
		await writeDue();
		expect((await stored('sample:poc-sample'))?.text).toBe(opened);
		applyEdit(ws, 'setAttr', 'effort 2d', 'effort 3d');
		await deliver(2);
		await writeDue();
		expect((await raw('sample:poc-sample'))?.result.revision).toBe(1);
	});

	it('holds one write per plan behind the one in flight: a newer record replaces it (review, 2026-12-17)', async () => {
		let release = (): void => undefined;
		let asked = 0;
		const cache = cacheOf({
			estimate: () =>
				++asked === 1 ? new Promise((r) => (release = () => r({}))) : Promise.resolve({}),
		});
		start();
		keep(cache);
		await deliver(1);
		await writeDue();
		// Revision 1's write is in flight, waiting for its estimate; the same text runs again.
		for (const revision of [2, 3, 4]) {
			runner.changed('now');
			await deliver(revision);
			await writeDue();
		}
		expect(asked).toBe(1);
		release();
		const e = await eventually(raw, (got) => got?.result.revision === 4);
		expect(e?.result.revision).toBe(4);
		// Revision 4's write ran next; 2 and 3 were replaced while they waited.
		expect(asked).toBe(2);
	});

	it('stops: drops a waiting write and sees no more records', async () => {
		const cache = cacheOf();
		start();
		const stop = cache.keep(PLAN_ID, ws, runner);
		await deliver(1);
		stop();
		await writeDue();
		applyEdit(ws, 'setAttr', 'effort 2d', 'effort 3d');
		await deliver(2);
		await writeDue();
		expect(await raw()).toBeUndefined();
	});
});

describe('ranFrom and clock (ADR-0015 #5 as amended)', () => {
	it('takes ranFrom from the send time when the runner clock stood still (device sleep)', async () => {
		const cache = cacheOf();
		start();
		keep(cache);
		// The plan has no `now`: the engine took the hour it ran in (09:00) for it.
		const now = '2026-12-17T09:00:00Z';
		// Two hours of sleep: the wall clock moved, the runner's clock did not.
		vi.setSystemTime(T0 + 2 * 3_600_000);
		clock = 40;
		await deliver(1, { project: { ...result(1).project!, now } });
		await writeDue();
		const e = await stored();
		expect(e?.ranFrom).toBe(T0 - 60_000);
		// Without the send time, ranFrom would be 11:29 and 09:00 outside the window: filed fixed.
		expect(e?.clock).toBe(true);
	});

	it('is fixed for a plan whose `now` is outside the run and no file reads the clock', async () => {
		const cache = cacheOf();
		start();
		keep(cache);
		clock = 300;
		vi.setSystemTime(T0 + 300);
		await deliver(1);
		await writeDue();
		const e = await stored();
		expect(e?.clock).toBe(false);
		expect(e?.ranFrom).toBe(T0 - 60_000);
	});
});

/** `cache.lookup` with fake timers: the database and the digest run on real time. */
async function lookup(cache: ScheduleCache, r: ScheduleRequest, key: CacheKey = PLAN_ID) {
	const p = cache.lookup(key, r);
	await settle();
	return p;
}

describe('lookup on reopen (A2, A3)', () => {
	async function written(over: Partial<ScheduleResult> = {}): Promise<void> {
		const cache = cacheOf();
		start();
		keep(cache);
		await deliver(1, over);
		await writeDue();
		expect(await stored()).toBeDefined();
	}

	it('misses under another build or host, or another entry format', async () => {
		await written();
		const r = requestNow();
		expect(await lookup(cacheOf(), r)).not.toBeNull();
		expect(await lookup(cacheOf({ identity: { ...ID, build: 'next' } }), r)).toBeNull();
		expect(await lookup(cacheOf({ identity: { ...ID, host: 'Mozilla/6.0' } }), r)).toBeNull();
		await new ScheduleDb(factory).put(PLAN_ID, { ...(await raw())!, v: 2 as 1 }, 20);
		expect(await lookup(cacheOf(), r)).toBeNull();
	});

	it('misses for any other text, and for another key', async () => {
		await written();
		const r = requestNow();
		expect(await lookup(cacheOf(), { ...r, files: { 'plan.tjp': `${PLAN}\n` } })).toBeNull();
		expect(await lookup(cacheOf(), r, 'sample:poc-sample')).toBeNull();
	});

	it('reuses a fixed plan on a later day (A3)', async () => {
		await written();
		const r = requestNow();
		const later = T0 + 30 * 86_400_000;
		expect(await lookup(cacheOf({ now: () => later }), r)).not.toBeNull();
	});

	it('reuses a day-bound plan 3 h later that day, not on the next day or with the clock set back', async () => {
		await written({ project: { ...result(1).project!, now: '2026-12-17T09:00:00Z' } });
		expect((await raw())?.clock).toBe(true);
		const r = requestNow();
		expect(await lookup(cacheOf({ now: () => T0 + 3 * 3_600_000 }), r)).not.toBeNull();
		const tomorrow = Date.parse('2026-12-18T00:00:01Z');
		expect(await lookup(cacheOf({ now: () => tomorrow }), r)).toBeNull();
		expect(await lookup(cacheOf({ now: () => T0 - 2 * 3_600_000 }), r)).toBeNull();
	});

	it('treats a damaged entry as a miss', async () => {
		const db = new ScheduleDb(factory);
		await db.put(PLAN_ID, 'damaged' as unknown as CachedSchedule, 20);
		expect(await lookup(cacheOf(), requestNow())).toBeNull();
		const text = await textKey(requestNow());
		const e = { v: 1, text, ...ID, ranFrom: T0, clock: false, result: null };
		await db.put(PLAN_ID, e as unknown as CachedSchedule, 20);
		expect(await lookup(cacheOf(), requestNow())).toBeNull();
	});
});

describe('failures are misses, never shown (ADR-0015 #7, #8)', () => {
	it('answers null after timeoutMs when the database never opens', async () => {
		factory.open = () => ({}) as IDBOpenDBRequest;
		const cache = cacheOf({ timeoutMs: 500 });
		let got: ScheduleResult | null | undefined;
		void cache.lookup(PLAN_ID, requestNow()).then((r) => (got = r));
		await settle();
		expect(got).toBeUndefined();
		vi.advanceTimersByTime(500);
		await settle();
		expect(got).toBeNull();
	});

	it('waits past 500 ms by default: a hung open answers null at the open limit', async () => {
		expect(LOOKUP_TIMEOUT_MS).toBeGreaterThan(OPEN_TIMEOUT_MS);
		factory.open = () => ({}) as IDBOpenDBRequest;
		const cache = cacheOf();
		let got: ScheduleResult | null | undefined;
		void cache.lookup(PLAN_ID, requestNow()).then((r) => (got = r));
		vi.advanceTimersByTime(OPEN_TIMEOUT_MS - 1);
		await settle();
		expect(got).toBeUndefined();
		vi.advanceTimersByTime(1);
		await settle();
		expect(got).toBeNull();
	});

	it('answers null at LOOKUP_TIMEOUT_MS when the database opens but the read never ends', async () => {
		const cache = cacheOf();
		await settle();
		vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(
			() => ({ objectStore: () => ({ get: () => ({}) }) }) as unknown as IDBTransaction,
		);
		let got: ScheduleResult | null | undefined;
		void cache.lookup(PLAN_ID, requestNow()).then((r) => (got = r));
		vi.advanceTimersByTime(LOOKUP_TIMEOUT_MS - 1);
		await settle();
		expect(got).toBeUndefined();
		vi.advanceTimersByTime(1);
		await settle();
		expect(got).toBeNull();
	});

	it('answers null when the database fails, and drop never rejects', async () => {
		factory.open = () => {
			throw new DOMException('no', 'SecurityError');
		};
		const cache = cacheOf();
		expect(await lookup(cache, requestNow())).toBeNull();
		await expect(cache.drop(PLAN_ID)).resolves.toBeUndefined();
	});
});

describe('quota (ADR-0015 #7, A8)', () => {
	async function seed(): Promise<void> {
		const db = new ScheduleDb(factory);
		const e = { v: 1 as const, text: 'x', ...ID, ranFrom: T0, clock: false, result: result(1) };
		await db.put('sample:gantt-200', e, 20);
	}

	it('writes nothing and empties the cache above 80% of the quota', async () => {
		await seed();
		const cache = cacheOf({ estimate: () => Promise.resolve({ usage: 81, quota: 100 }) });
		start();
		keep(cache);
		await deliver(1);
		await writeDue();
		expect(
			await eventually(
				() => raw('sample:gantt-200'),
				(e) => !e,
			),
		).toBeUndefined();
		expect(await raw()).toBeUndefined();
	});

	it('writes at 80% of the quota (the other tests here have no estimate, and write)', async () => {
		await seed();
		const cache = cacheOf({ estimate: () => Promise.resolve({ usage: 80, quota: 100 }) });
		start();
		keep(cache);
		await deliver(1);
		await writeDue();
		expect(await stored()).toBeDefined();
		expect(await raw('sample:gantt-200')).toBeDefined();
	});

	it('empties the cache on QuotaExceededError, with no retry', async () => {
		await seed();
		const proto = FDBObjectStore.prototype;
		const put = proto.put;
		let tries = 0;
		proto.put = function () {
			tries++;
			throw new DOMException('full', 'QuotaExceededError');
		};
		try {
			const cache = cacheOf();
			start();
			keep(cache);
			await deliver(1);
			await writeDue();
			await writeDue();
		} finally {
			proto.put = put;
		}
		expect(
			await eventually(
				() => raw('sample:gantt-200'),
				(e) => !e,
			),
		).toBeUndefined();
		expect(tries).toBe(1);
	});
});

describe('drop (ADR-0015 #7)', () => {
	it("deletes the plan's entry and no other", async () => {
		const db = new ScheduleDb(factory);
		const e = { v: 1 as const, text: 'x', ...ID, ranFrom: T0, clock: false, result: result(1) };
		await db.put(PLAN_ID, e, 20);
		await db.put('sample:gantt-200', e, 20);
		await cacheOf().drop(PLAN_ID);
		expect(await raw()).toBeUndefined();
		expect(await raw('sample:gantt-200')).toBeDefined();
	});

	it('lets no write put a dropped plan back, in flight or to come (review, 2026-12-17)', async () => {
		let release = (): void => undefined;
		const cache = cacheOf({ estimate: () => new Promise((r) => (release = () => r({}))) });
		start();
		keep(cache);
		await deliver(1);
		await writeDue();
		// The write is in flight, waiting for its estimate, when the plan is removed.
		await cache.drop(PLAN_ID);
		release();
		await settle();
		expect(await raw()).toBeUndefined();
		// The keeper stops its writer after the removal; a record that comes first is not written.
		runner.changed('now');
		await deliver(2);
		await writeDue();
		release();
		await settle();
		expect(await raw()).toBeUndefined();
	});
});
