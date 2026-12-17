// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The engine on a repeat visit (phase-4.md 9.3, T12; adopted by the user on 2026-12-01), in the
 * timing tier (ADR-0016 section 1: `@timing`, one worker, a failed assertion is a signal). With the
 * service worker on (lib/sw-rig.ts, the site served as Pages serves it), on `gantt-200`:
 *
 * 1. a first visit, until "Ready to work offline": Chromium's engine cache keeps ruby.wasm
 *    uncompressed, WebKit's keeps the published file (no code cache there; the user, 2026-12-01);
 * 2. a warm-up visit, in Chromium the first streamed compile: it writes its code cache beside the
 *    entry (the wait is for the origin's storage to grow, not a fixed time);
 * 3. three repeat visits, each a new page: the first schedule, the worker's boot, and the page's
 *    long tasks that start inside the boot. The first is traced on Chromium.
 *
 * Asserted: on Chromium every repeat boot compiled ruby.wasm as it streamed and the module came from
 * the code cache (`wasm.Deserialize` in the trace), on WebKit every boot gunzipped the published
 * file; on desktop, no long task starts inside the boot
 * (phase-0 deviation 2: before T12 every repeat visit had one to three, 123 to 226 ms). That one is
 * timing-sensitive: on a busy machine the page's own start-up tasks run late enough to start inside
 * the boot (one run at load 27 had three), so it lives here, where the job waits for a quiet
 * machine (PERF_MAX_LOAD) and a failure is a signal. WebKit has
 * no code cache and no Long Tasks API: it records the first schedule and the boot. Written to
 * test-results/repeat-visit.json, which scripts/ci/timing-check.mjs judges (first schedule against
 * the 4 s of engine ready, P3; the longest boot task against 50 ms).
 */
import os from 'node:os';
import type { Page } from '@playwright/test';
import { perfEnvironment, recordInto } from './lib/perf-env';
import {
	engineBoots,
	engineCacheEntry,
	expect,
	keptEntry,
	publishedInterpreter,
	readyOffline,
	test,
	type EngineBoot,
} from './lib/sw-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

// The visits measure the engine's first schedule, so the last-schedule cache (ADR-0015) is off for them.
const START = 'app?sample=gantt-200&mode=visual&schedule-cache=off';
const RUNS = 3;

interface LongTask {
	start: number;
	duration: number;
}

/** Before each page loads: its long tasks, and when the strip first says "Scheduled". */
function instruments(): void {
	const s = { longTasks: [] as LongTask[], scheduled: null as number | null };
	(window as unknown as { __repeat: typeof s }).__repeat = s;
	try {
		new PerformanceObserver((l) => {
			for (const e of l.getEntries())
				s.longTasks.push({ start: e.startTime, duration: e.duration });
		}).observe({ type: 'longtask', buffered: true });
	} catch {
		// No Long Tasks API (WebKit).
	}
	const look = (): void => {
		const strip = document.querySelector('[aria-label="Plan status"]')?.textContent ?? '';
		if (strip.includes('Scheduled')) s.scheduled = performance.now();
		else requestAnimationFrame(look);
	};
	requestAnimationFrame(look);
}

/** The page's marks once the first schedule is in, with its clock's origin. */
async function marks(page: Page) {
	await expect
		.poll(() => page.evaluate(() => (window as unknown as Win).__repeat.scheduled), {
			timeout: READY_TIMEOUT_MS,
		})
		.not.toBeNull();
	return page.evaluate(() => ({
		...(window as unknown as Win).__repeat,
		timeOrigin: performance.timeOrigin,
	}));
}
type Win = { __repeat: { longTasks: LongTask[]; scheduled: number | null } };

const usage = (page: Page): Promise<number> =>
	page.evaluate(async () => (await navigator.storage.estimate()).usage ?? 0);

/** With PERF_MAX_LOAD (the timing job), waits up to two minutes for the machine to be that quiet. */
async function waitQuiet(): Promise<void> {
	const max = Number(process.env['PERF_MAX_LOAD'] ?? '0');
	if (!max) return;
	await expect
		.poll(() => os.loadavg()[0] ?? 0, { timeout: 120_000, intervals: [5_000] })
		.toBeLessThan(max)
		.catch(() => undefined);
}

test.describe('engine on a repeat visit', { tag: '@timing' }, () => {
	test.setTimeout(READY_TIMEOUT_MS * 6);

	test('gantt-200: the boot compiles from the code cache, with no long task', async ({
		browser,
		browserName,
		context,
		page,
		site,
	}, info) => {
		const chromium = browserName === 'chromium';
		const interp = publishedInterpreter(site.base);
		await context.addInitScript(instruments);

		await test.step('a first visit, until ready to work offline', async () => {
			await page.goto(START);
			await marks(page);
			await readyOffline(page);
			expect(await engineCacheEntry(page, site.base, interp.url)).toEqual(
				keptEntry(interp, chromium),
			);
		});

		await test.step('a warm-up visit: the first streamed compile writes the code cache', async () => {
			const before = await usage(page);
			await page.close();
			const warm = await context.newPage();
			await warm.goto(START);
			await marks(warm);
			// Chromium keeps its code cache beside the entry (about 4 MB, once the hot code is optimised).
			if (chromium)
				await expect
					.poll(() => usage(warm), { timeout: READY_TIMEOUT_MS })
					.toBeGreaterThan(before + 1_000_000);
			await warm.close();
		});

		const runs: {
			firstScheduleMs: number;
			boot: EngineBoot;
			bootLongTasks: LongTask[];
			longestBootTaskMs: number;
			load: number;
		}[] = [];
		let codeCacheHit: boolean | null = null;
		const env: { value?: Awaited<ReturnType<typeof perfEnvironment>> } = {};
		for (let i = 0; i < RUNS; i++) {
			await test.step(`repeat visit ${i + 1}`, async () => {
				await waitQuiet();
				const load = os.loadavg()[0] ?? 0;
				const p = await context.newPage();
				const boots = engineBoots(p);
				const traced = chromium && i === 0;
				if (traced) await browser.startTracing(p, { categories: ['v8.wasm'] });
				await p.goto(START);
				const m = await marks(p);
				await expect.poll(() => boots.length).toBeGreaterThan(0);
				if (traced) {
					const trace = JSON.parse((await browser.stopTracing()).toString('utf8')) as {
						traceEvents: { name?: string }[];
					};
					codeCacheHit = trace.traceEvents.some((e) => e.name === 'wasm.Deserialize');
				}
				env.value ??= await perfEnvironment(p, info);
				await p.close();
				const boot = boots[0]!;
				// The boot on the page's clock: from the worker's `bootEngine` call to its `ready`.
				const end = boot.endedAt - m.timeOrigin;
				const start = end - boot.totalMs;
				const bootLongTasks = m.longTasks
					.filter((t) => t.start >= start && t.start < end)
					.map((t) => ({ start: Math.round(t.start), duration: Math.round(t.duration) }));
				runs.push({
					firstScheduleMs: Math.round(m.scheduled!),
					boot,
					bootLongTasks,
					longestBootTaskMs: Math.max(0, ...bootLongTasks.map((t) => t.duration)),
					load: Math.round(load * 100) / 100,
				});
			});
		}
		recordInto('repeat-visit.json', info.project.name, {
			...env.value,
			sample: 'gantt-200',
			note: 'ms of page time from navigation; boot: the engine worker, bootEngine to ready; bootLongTasks: long tasks that start inside the boot',
			codeCacheHit,
			runs,
		});

		expect(runs.map((r) => r.boot.streamed)).toEqual(runs.map(() => chromium));
		if (chromium) expect(codeCacheHit, 'wasm.Deserialize in the trace').toBe(true);
		if (info.project.name === 'desktop')
			expect(runs.map((r) => r.bootLongTasks)).toEqual(runs.map(() => []));
	});
});
