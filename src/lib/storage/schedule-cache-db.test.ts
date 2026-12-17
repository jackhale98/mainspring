// SPDX-License-Identifier: GPL-2.0-or-later
// The last-schedule cache's database (ADR-0015 #7; schedule-cache-db.ts) on fake-indexeddb: its
// name, version and store, values under their key as stored, trimming to the newest `ranFrom`
// (never the entry just written), delete, clear, another tab's upgrade, and a failed open tried
// again by the next call, and `warm`.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { makeResult } from '../../engine/testing/fake-worker';
import type { CachedSchedule, CacheKey } from './schedule-cache';
import { OPEN_TIMEOUT_MS, SCHEDULE_DB, ScheduleDb } from './schedule-cache-db';

const entry = (ranFrom: number): CachedSchedule => ({
	v: 1,
	text: 'a'.repeat(64),
	build: 'b',
	host: 'h',
	ranFrom,
	clock: false,
	result: makeResult(ranFrom),
});

const IDS: CacheKey[] = [
	'sample:poc-sample',
	'sample:gantt-200',
	'2f0b8a14-6f7e-4c52-9a51-1f0e4b8b1c11',
	'c3a3d0f8-1f8e-4f6b-8a57-0b1d1b0f9e22',
];

async function keys(factory: IDBFactory): Promise<IDBValidKey[]> {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const r = factory.open(SCHEDULE_DB);
		r.onsuccess = () => resolve(r.result);
		r.onerror = () => reject(r.error);
	});
	try {
		return await new Promise((resolve) => {
			const r = db.transaction('last').objectStore('last').getAllKeys();
			r.onsuccess = () => resolve(r.result);
		});
	} finally {
		db.close();
	}
}

describe('ScheduleDb', () => {
	it('stores entries in `mainspring-schedules` v1, store `last`, under their key', async () => {
		const factory = new IDBFactory();
		const db = new ScheduleDb(factory);
		expect(await db.get(IDS[0]!)).toBeUndefined();
		await db.put(IDS[0]!, entry(5), 20);
		expect(await db.get(IDS[0]!)).toEqual(entry(5));
		const [info] = await factory.databases();
		expect(info).toEqual({ name: 'mainspring-schedules', version: 1 });
		expect(await keys(factory)).toEqual([IDS[0]]);
	});

	it('keeps the newest `max` by ranFrom, never deleting the entry just written', async () => {
		const factory = new IDBFactory();
		const db = new ScheduleDb(factory);
		await db.put(IDS[0]!, entry(300), 2);
		await db.put(IDS[1]!, entry(100), 2);
		await db.put(IDS[2]!, entry(200), 2);
		expect((await keys(factory)).sort()).toEqual([IDS[0], IDS[2]].sort());
		// Written with the oldest ranFrom (a clock set back): the next oldest goes instead.
		await db.put(IDS[3]!, entry(50), 2);
		expect((await keys(factory)).sort()).toEqual([IDS[0], IDS[3]].sort());
		// Rewriting an entry keeps the count.
		await db.put(IDS[0]!, entry(400), 2);
		expect((await keys(factory)).sort()).toEqual([IDS[0], IDS[3]].sort());
	});

	it('deletes one entry, and all of them', async () => {
		const db = new ScheduleDb(new IDBFactory());
		await db.put(IDS[0]!, entry(1), 20);
		await db.put(IDS[1]!, entry(2), 20);
		await db.delete(IDS[0]!);
		expect(await db.get(IDS[0]!)).toBeUndefined();
		expect(await db.get(IDS[1]!)).toEqual(entry(2));
		await db.clear();
		expect(await db.get(IDS[1]!)).toBeUndefined();
	});

	it("closes for another tab's upgrade, and then rejects at the older version, never hangs", async () => {
		const factory = new IDBFactory();
		const db = new ScheduleDb(factory);
		await db.put(IDS[0]!, entry(1), 20);
		// Another tab upgrades: this connection closes rather than block it.
		await new Promise<void>((resolve, reject) => {
			const r = factory.open(SCHEDULE_DB, 2);
			r.onsuccess = () => {
				r.result.close();
				resolve();
			};
			r.onerror = () => reject(r.error);
		});
		// Version 2 is newer than this code's: opening at 1 fails, and keeps failing as a rejection.
		await expect(db.get(IDS[0]!)).rejects.toBeTruthy();
		await expect(db.get(IDS[0]!)).rejects.toBeTruthy();
	});

	it('rejects when the database cannot be opened, and tries again on the next call', async () => {
		const factory = new IDBFactory();
		const open = factory.open.bind(factory);
		let fail = true;
		factory.open = (name: string, version?: number) => {
			if (fail) throw new DOMException('blocked', 'SecurityError');
			return open(name, version);
		};
		const db = new ScheduleDb(factory);
		await expect(db.get(IDS[0]!)).rejects.toThrow('blocked');
		fail = false;
		expect(await db.get(IDS[0]!)).toBeUndefined();
	});

	it('warm opens the connection the next calls use, and a failed warm is tried again', async () => {
		const factory = new IDBFactory();
		const open = factory.open.bind(factory);
		let opens = 0;
		let fail = true;
		factory.open = (name: string, version?: number) => {
			opens += 1;
			if (fail) throw new DOMException('blocked', 'SecurityError');
			return open(name, version);
		};
		const failed = new ScheduleDb(factory);
		failed.warm();
		await new Promise((r) => setTimeout(r, 0));
		fail = false;
		expect(await failed.get(IDS[0]!)).toBeUndefined();
		expect(opens).toBe(2);

		opens = 0;
		const db = new ScheduleDb(factory);
		db.warm();
		expect(opens).toBe(1);
		await db.put(IDS[0]!, entry(1), 20);
		expect(await db.get(IDS[0]!)).toEqual(entry(1));
		expect(opens).toBe(1);
	});

	it('rejects an open that has not settled after OPEN_TIMEOUT_MS, opens again, and closes a late connection (review, 2026-12-17)', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const factory = new IDBFactory();
			const open = factory.open.bind(factory);
			// The first open hangs, as WebKit's can (ADR-0015 #8); its request settles only when told.
			const hung: Partial<Record<'onsuccess' | 'onerror' | 'onupgradeneeded', () => void>> & {
				result?: IDBDatabase;
			} = {};
			let calls = 0;
			factory.open = (name: string, version?: number) =>
				++calls === 1 ? (hung as unknown as IDBOpenDBRequest) : open(name, version);
			const db = new ScheduleDb(factory);
			let failed: string | null = null;
			const first = db.get(IDS[0]!).catch((e: unknown) => (failed = (e as DOMException).name));
			vi.advanceTimersByTime(OPEN_TIMEOUT_MS - 1);
			await Promise.resolve();
			expect(failed).toBeNull();
			vi.advanceTimersByTime(1);
			await first;
			expect(failed).toBe('TimeoutError');
			expect(await db.get(IDS[0]!)).toBeUndefined();
			expect(calls).toBe(2);
			const close = vi.fn();
			hung.result = { close } as unknown as IDBDatabase;
			hung.onsuccess?.();
			expect(close).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
		}
	});
});
