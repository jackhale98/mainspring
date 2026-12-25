// SPDX-License-Identifier: GPL-2.0-or-later
// The last-schedule cache's main-thread cost (phase-4.md 35 A7; ADR-0015 #9), in the timing tier:
// on `fedora-res` (a 549 KB result) at 4x CPU, the writer's key task (JSON.stringify and
// TextEncoder in its idle task) stays within 50 ms, the tasks that read the entry back on a reload
// (IndexedDB's deserialisation in the get's success task) within 70 ms (user, 2026-12-25: nightly
// runs took 39 to 67 ms), and the put's task (its structured clone, the one idle-time save) within
// 65 ms (user, 2026-12-23: a nightly run took 64 ms). The read's key runs in the app's start-up
// task, so that task is recorded, not asserted; when the database is open by then, the get is asked
// for in that same task, and only the get call's own time is judged. Desktop asserts and Pixel 7
// records, both traced at 4x CPU; the iPhone (WebKit has neither tracing nor throttling) runs the
// same steps unthrottled and records the put call and the read's hit only. Writes
// test-results/schedule-cache-timing-<project>.json with the environment and prints the same.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './lib/fixtures';
import { isTouch } from './lib/gantt-rig';
import { perfEnvironment, recordFile } from './lib/perf-env';
import { READY_TIMEOUT_MS, editor, strip } from './lib/text-mode';
import { tasksOfMarks, type MarkedTask } from './lib/trace-max-task';

test.setTimeout(READY_TIMEOUT_MS * 3);

/** A7's limits: no main-thread task over 50 ms from the key, 70 ms from the read or 65 ms from the put. */
const KEY_LIMIT_MS = 50;
const READ_LIMIT_MS = 70;
const PUT_LIMIT_MS = 65;
const KEY = 'mainspring:cache-key';
const PUT = 'mainspring:cache-put';
const GET = 'mainspring:cache-get';
const GOT = 'mainspring:cache-got';

/** Before the page loads: a mark where the cache hashes, puts and gets, and the put's own time. */
function marks(): void {
	const w = window as unknown as {
		__cache: { puts: number[]; gets: boolean[]; getMs: number[]; keys: number[]; done: number };
	};
	w.__cache = { puts: [], gets: [], getMs: [], keys: [], done: 0 };
	const mark = (n: string): void => void performance.mark(n);
	const digest = crypto.subtle.digest.bind(crypto.subtle);
	crypto.subtle.digest = (alg: AlgorithmIdentifier, data: BufferSource) => {
		mark('mainspring:cache-key');
		w.__cache.keys.push(data.byteLength);
		return digest(alg, data);
	};
	const put = IDBObjectStore.prototype.put;
	IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: [unknown, IDBValidKey?]) {
		if (this.name !== 'last') return put.apply(this, a);
		mark('mainspring:cache-put');
		const t0 = performance.now();
		const r = put.apply(this, a);
		w.__cache.puts.push(performance.now() - t0);
		this.transaction.addEventListener('complete', () => void (w.__cache.done += 1));
		return r;
	};
	const get = IDBObjectStore.prototype.get;
	IDBObjectStore.prototype.get = function (this: IDBObjectStore, q: IDBValidKey | IDBKeyRange) {
		if (this.name !== 'last') return get.call(this, q);
		mark('mainspring:cache-get');
		const t0 = performance.now();
		const r = get.call(this, q);
		w.__cache.getMs.push(performance.now() - t0);
		r.addEventListener('success', () => {
			mark('mainspring:cache-got');
			w.__cache.gets.push(r.result !== undefined);
		});
		return r;
	};
}

const cache = (page: Page) =>
	page.evaluate(
		() =>
			(
				window as unknown as {
					__cache: {
						puts: number[];
						gets: boolean[];
						getMs: number[];
						keys: number[];
						done: number;
					};
				}
			).__cache,
	);

async function ready(page: Page): Promise<void> {
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

async function traced(
	page: Page,
	body: () => Promise<void>,
	names: string[],
): Promise<MarkedTask[]> {
	const browser = page.context().browser()!;
	if (browser.browserType().name() !== 'chromium') {
		await body();
		return [];
	}
	await browser.startTracing(page, {
		categories: ['devtools.timeline', 'toplevel', 'blink.user_timing'],
	});
	await body();
	const raw = await browser.stopTracing();
	// PHASE4_TRACE_DIR=<dir> keeps each trace, to see what a long task was.
	const dir = process.env['PHASE4_TRACE_DIR'];
	if (dir) fs.writeFileSync(path.join(dir, `cache-trace-${Date.now()}.json`), raw);
	return tasksOfMarks(JSON.parse(raw.toString('utf8')), names);
}

test(
	'the last-schedule cache on fedora-res at 4x CPU: its key task stays within 50 ms, its read within 70 ms, its put within 65 ms (A7)',
	{ tag: '@timing' },
	async ({ page, browserName }, info) => {
		const chromium = browserName === 'chromium';
		await page.addInitScript(marks);
		await page.goto('/app?sample=fedora-res&mode=text');
		await ready(page);
		// The sample's own entry first, unthrottled, so the traced write is the copy's.
		await expect.poll(async () => (await cache(page)).puts.length, { timeout: 30_000 }).toBe(1);
		if (chromium) {
			const cdp = await page.context().newCDPSession(page);
			await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
		}
		const env = await perfEnvironment(page, info, chromium ? 4 : 1);

		// The write: the first change stores a copy; its result is written 2 s later, when idle.
		let putMs: number[] = [];
		const write = await traced(page, async () => {
			await editor(page).click();
			await page.keyboard.press('ControlOrMeta+Home');
			await page.keyboard.insertText('# a7\n');
			await expect(page).not.toHaveURL(/[?&]sample=/, { timeout: 60_000 });
			await expect.poll(async () => (await cache(page)).puts.length, { timeout: 120_000 }).toBe(2);
			putMs = (await cache(page)).puts;
			// The trace ends once the put's transaction has committed.
			await expect.poll(async () => (await cache(page)).done, { timeout: 30_000 }).toBe(2);
		}, [KEY, PUT]);

		// The read: a reload opens the copy, and its start run is answered from the cache.
		let hit: boolean[] = [];
		let getMs: number[] = [];
		const read = await traced(page, async () => {
			await page.reload();
			await expect.poll(async () => (await cache(page)).gets.length, { timeout: 120_000 }).toBe(1);
			({ gets: hit, getMs } = await cache(page));
			await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
		}, [KEY, GET, GOT]);

		// The writer's tasks: its key (the last digest before the put) and the put.
		const p = write.findIndex((t) => t.mark === PUT);
		const writeTasks = [
			write
				.slice(0, Math.max(p, 0))
				.filter((t) => t.mark === KEY)
				.at(-1),
			write[p],
		];
		const readTasks = [read.find((t) => t.mark === GET), read.find((t) => t.mark === GOT)];
		// Asked for in the start-up task (the one with the read's key): that task is not the cache's.
		const readKey = read.find((t) => t.mark === KEY) ?? null;
		const inStartUp = readKey !== null && readKey.startUs === readTasks[0]?.startUs;
		const getTaskMs = inStartUp ? getMs[0] : readTasks[0]?.taskMs;
		const asserted = [...writeTasks, ...readTasks].map((t) => t?.taskMs ?? null);
		const put = writeTasks[1]?.taskMs ?? null;
		const keyMs = writeTasks[0]?.taskMs ?? null;
		const reads = [getTaskMs, readTasks[1]?.taskMs].map((v) => v ?? Infinity);
		const report = {
			environment: env,
			note: 'taskMs: the main-thread task holding each mark (all it ran, not only the cache); putSyncMs: the put call alone (the structured clone). The read key shares the start-up task, so it is recorded, not asserted; so is a get asked for in it, where getSyncMs is judged instead.',
			write: { tasks: write, putSyncMs: putMs[1] ?? null },
			read: {
				tasks: read,
				hit: hit[0] ?? null,
				readKeyTask: readKey,
				getInStartUp: inStartUp,
				getSyncMs: getMs[0] ?? null,
			},
			putMs: put,
			putLimitMs: PUT_LIMIT_MS,
			keyMs,
			readMs: chromium ? Math.max(...reads) : null,
			keyLimitMs: KEY_LIMIT_MS,
			readLimitMs: READ_LIMIT_MS,
		};
		recordFile(`schedule-cache-timing-${info.project.name}`, report);
		console.log(`schedule-cache A7 ${info.project.name}`, JSON.stringify(report));
		if (!chromium) return;
		expect(
			asserted.every((v) => v !== null),
			'each mark is in a main-thread task',
		).toBe(true);
		if (!isTouch(info)) {
			expect(report.putMs, 'the put task').toBeLessThanOrEqual(PUT_LIMIT_MS);
			expect(report.keyMs, 'the key task').toBeLessThanOrEqual(KEY_LIMIT_MS);
			expect(report.readMs, 'the read tasks').toBeLessThanOrEqual(READ_LIMIT_MS);
		}
	},
);
