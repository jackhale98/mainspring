// SPDX-License-Identifier: GPL-2.0-or-later
// The wasm code-cache measurement of phase-4.md 9.3 (T12; docs/phases/phase-4-spike-t12.md). Test
// tooling only; nothing here ships.
//
// It serves the built `dist/` as GitHub Pages does (scripts/serve-pages.mjs, root base), with the
// service worker allowed, and compares two forms of ruby.wasm in the engine cache, on one build,
// each in a browser profile of its own:
//
// - `gzip`: the file as published (application/gzip), which the engine worker gunzips, checks and
//   compiles with `WebAssembly.compile` (the shipped path);
// - `wasm`: the uncompressed bytes as `application/wasm`. With the spike's streamed loader (commit
//   decfac44, reverted: `git cherry-pick decfac44` to measure again) the worker compiles them with
//   `WebAssembly.compileStreaming` while a tee is checked, so Chromium's code cache can serve them.
//   That commit also logs the worker's boot timings (`[engine] boot` in its console); without it
//   `boot` is null and long tasks cannot be placed in the boot.
//
// Each profile gets an online visit (the service worker installs), its form set in the engine
// cache, and a warm-up visit (Chromium writes its code cache). Repeat visits then alternate (ABBA),
// each in a new browser on its profile, so only what is on disk carries over. Per visit: page-time
// marks (engine ready; first schedule, "Scheduled"), boot timings, long tasks until the first
// schedule (those starting inside the boot are the boot's), the longest rAF gap, the load average.
// `--probe` changes text every frame, so each frame needs raster (as phase-0's typing did).
// `--trace` adds a traced visit per form (Chromium): V8's wasm events by name and the main thread's
// longest task with its CPU time. Storage (`navigator.storage.estimate()`, cache bytes, folders on
// disk) after the warm-up and after the runs.
//
//   npm run build
//   node scripts/wasm-cache-spike.mjs [--runs 5] [--sample gantt-200] [--browser chromium|webkit]
//     [--device "Desktop Chrome"] [--probe] [--trace] [--out file.json] [--dir <scratch dir>]
//   (WebKit: PLAYWRIGHT_BROWSERS_PATH as for npm run test:e2e:iphone.)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, devices, webkit } from '@playwright/test';
import { createPagesServer } from './serve-pages.mjs';

const { values: opt } = parseArgs({
	options: {
		runs: { type: 'string', default: '5' },
		sample: { type: 'string', default: 'gantt-200' },
		browser: { type: 'string', default: 'chromium' },
		device: { type: 'string', default: 'Desktop Chrome' },
		probe: { type: 'boolean', default: false },
		trace: { type: 'boolean', default: false },
		out: { type: 'string', default: 'test-results/wasm-cache-spike.json' },
		dir: { type: 'string' },
	},
});
/** @typedef {'gzip' | 'wasm'} Form */
/** @type {Form[]} */
const FORMS = ['gzip', 'wasm'];
const RUNS = Number(opt.runs);
const DIST = path.resolve('dist');
const TIMEOUT_MS = 180_000;
/** Chromium writes its code cache a little after the module's hot code is optimised. */
const SETTLE_MS = 6000;
const ENGINE_CACHE = 'mainspring-engine/';
const work = opt.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'wasm-cache-spike-'));
const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'engine/manifest.json'), 'utf8'));
const RUBY = `engine/${manifest.ruby.path}`;

// The site, and `/__spike/<file>`: a published engine file past the service worker's routes, so a
// profile's cache can be given the published bytes without the service worker answering.
const pages = createPagesServer({ dir: DIST, base: '/' });
const serve = /** @type {import('node:http').RequestListener} */ (pages.listeners('request')[0]);
const server = createServer((req, res) => {
	if (!req.url?.startsWith('/__spike/')) return serve(req, res);
	res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store' });
	res.end(fs.readFileSync(path.join(DIST, 'engine', path.basename(req.url))));
});
await new Promise((resolve) => server.listen(0, 'localhost', () => resolve(undefined)));
const ORIGIN = `http://localhost:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
const START = `${ORIGIN}/app/?sample=${opt.sample}&mode=visual`;

const browserType = opt.browser === 'webkit' ? webkit : chromium;
const { defaultBrowserType: _, ...device } = devices[opt.device] ?? {};
if (!_) throw new Error(`unknown device ${opt.device}`);
const profileOf = (/** @type {Form} */ form) => path.join(work, `profile-${opt.browser}-${form}`);
const launch = (/** @type {Form} */ form) =>
	browserType.launchPersistentContext(profileOf(form), {
		...device,
		headless: true,
		serviceWorkers: 'allow',
	});
const round = (/** @type {number | null | undefined} */ v) => (v == null ? null : Math.round(v));
const load1 = () => Math.round(os.loadavg()[0] * 10) / 10;

/** In the page, before it loads: marks, long tasks, rAF gaps, and the optional raster probe. */
function instruments(/** @type {{ probe: boolean }} */ { probe }) {
	const s = { marks: /** @type {Record<string, number>} */ ({}), longTasks: [], gap: 0 };
	/** @type {any} */ (window).__spike = s;
	try {
		new PerformanceObserver((l) => {
			for (const e of l.getEntries())
				/** @type {any[]} */ (s.longTasks).push({ start: e.startTime, duration: e.duration });
		}).observe({ type: 'longtask', buffered: true });
	} catch {
		// No long-task timing (WebKit): the rAF gap tells.
	}
	let last = performance.now();
	let n = 0;
	/** @type {HTMLElement | null} */
	let probeEl = null;
	const frame = (/** @type {number} */ t) => {
		if (s.marks['scheduled'] === undefined && n++ > 0) s.gap = Math.max(s.gap, t - last);
		last = t;
		const status = document.querySelector('[data-testid="engine-status"]')?.textContent ?? '';
		if (/Ready/.test(status)) s.marks['engineReady'] ??= t;
		const strip = document.querySelector('[aria-label="Plan status"]')?.textContent ?? '';
		if (/Scheduled/.test(strip)) s.marks['scheduled'] ??= t;
		if (probe && document.body) {
			probeEl ??= document.body.appendChild(document.createElement('div'));
			probeEl.style.cssText =
				'position:fixed;left:4px;bottom:4px;z-index:99999;font:12px monospace';
			probeEl.textContent = `frame ${n} ${Math.random().toString(36).slice(2)}`;
		}
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
}

/** Starts a Chromium trace; the returned function ends it, writes `file` and summarises it. */
async function startTrace(/** @type {import('@playwright/test').BrowserContext} */ ctx, page) {
	const cdp = await ctx.newCDPSession(page);
	const categories = ['devtools.timeline', 'toplevel', 'v8.wasm', 'v8', 'blink'];
	await cdp.send('Tracing.start', {
		transferMode: 'ReturnAsStream',
		traceConfig: { includedCategories: [...categories, 'disabled-by-default-v8.wasm.detailed'] },
	});
	return async (/** @type {string} */ file) => {
		const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
		await cdp.send('Tracing.end');
		const { stream } = /** @type {{ stream: string }} */ (await done);
		const out = fs.openSync(file, 'w');
		for (let eof = false; !eof;) {
			const chunk = await cdp.send('IO.read', { handle: stream });
			fs.writeSync(out, chunk.base64Encoded ? Buffer.from(chunk.data, 'base64') : chunk.data);
			eof = chunk.eof;
		}
		fs.closeSync(out);
		await cdp.send('IO.close', { handle: stream });
		const json = JSON.parse(fs.readFileSync(file, 'utf8'));
		return summarizeTrace(Array.isArray(json) ? json : json.traceEvents);
	};
}

/** V8's wasm events by name (count, total and longest ms); the page main thread's longest task. */
function summarizeTrace(/** @type {any[]} */ events) {
	const names = new Map();
	for (const e of events)
		if (e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, e.args?.name);
	/** @type {Record<string, { count: number, totalMs: number, maxMs: number }>} */
	const wasm = {};
	/** @type {Map<string, any[]>} */
	const mains = new Map();
	for (const e of events) {
		if (/wasm/i.test(e.name ?? '')) {
			const w = (wasm[e.name] ??= { count: 0, totalMs: 0, maxMs: 0 });
			w.count++;
			w.totalMs += (e.dur ?? 0) / 1000;
			w.maxMs = Math.max(w.maxMs, (e.dur ?? 0) / 1000);
		}
		const key = `${e.pid}:${e.tid}`;
		if (names.get(key) !== 'CrRendererMain' || e.ph !== 'X' || !/RunTask$/.test(e.name ?? ''))
			continue;
		if (!mains.has(key)) mains.set(key, []);
		mains.get(key)?.push(e);
	}
	for (const w of Object.values(wasm)) {
		w.totalMs = Math.round(w.totalMs * 10) / 10;
		w.maxMs = Math.round(w.maxMs * 10) / 10;
	}
	// The page's main thread is the renderer main thread with the most tasks.
	const tasks = [...mains.values()].sort((a, b) => b.length - a.length)[0] ?? [];
	const longest = tasks.reduce((m, e) => ((e.dur ?? 0) > (m?.dur ?? -1) ? e : m), null);
	return {
		mainLongestTaskMs: round((longest?.dur ?? 0) / 1000),
		mainLongestTaskCpuMs: longest?.tdur === undefined ? null : round(longest.tdur / 1000),
		wasm,
	};
}

/** Waits until the page shows the first schedule and the engine is ready. */
const scheduled = (/** @type {import('@playwright/test').Page} */ page) =>
	page.waitForFunction(
		() => {
			const m = /** @type {any} */ (window).__spike?.marks;
			return m?.scheduled !== undefined && m?.engineReady !== undefined;
		},
		undefined,
		{ timeout: TIMEOUT_MS, polling: 100 },
	);

/** One repeat visit (`trace`: the trace file). */
async function visit(/** @type {Form} */ form, /** @type {string | undefined} */ trace) {
	const loadBefore = load1();
	const ctx = await launch(form);
	await ctx.addInitScript(instruments, { probe: opt.probe });
	const page = ctx.pages()[0] ?? (await ctx.newPage());
	/** @type {any} */
	let boot = null;
	page.on('worker', (w) =>
		w.on('console', (m) => {
			if (m.text().startsWith('[engine] boot ')) boot = JSON.parse(m.text().slice(14));
		}),
	);
	const stopTrace = trace && opt.browser === 'chromium' ? await startTrace(ctx, page) : null;
	await page.goto(START);
	await scheduled(page);
	const d = await page.evaluate(() => {
		const s = /** @type {any} */ (window).__spike;
		return {
			timeOrigin: performance.timeOrigin,
			marks: s.marks,
			gap: s.gap,
			longTasks: s.longTasks
				.filter((/** @type {any} */ t) => t.start <= s.marks.scheduled)
				.map((/** @type {any} */ t) => ({
					start: Math.round(t.start),
					duration: Math.round(t.duration),
				})),
		};
	});
	const traced = stopTrace ? await stopTrace(/** @type {string} */ (trace)) : null;
	await page.waitForTimeout(SETTLE_MS);
	await ctx.close();
	// The boot on the page's clock: from the worker's `bootEngine` call to its `ready`.
	const bootEnd = boot?.endedAt ? boot.endedAt - d.timeOrigin : null;
	const bootStart = bootEnd === null ? null : bootEnd - boot.totalMs;
	/** @type {{ start: number, duration: number }[]} */
	const longTasks = d.longTasks;
	const inBoot = longTasks.filter(
		(t) => bootEnd !== null && t.start >= bootStart && t.start < bootEnd,
	);
	return {
		form,
		firstScheduleMs: round(d.marks.scheduled),
		engineReadyMs: round(d.marks.engineReady),
		boot,
		bootStartMs: round(bootStart),
		bootEndMs: round(bootEnd),
		longTasks,
		bootLongTasks: inBoot,
		bootLongestTaskMs: Math.max(0, ...inBoot.map((t) => t.duration)),
		afterReadyLongTasks: longTasks.filter((t) => bootEnd !== null && t.start >= bootEnd),
		maxGapMs: round(d.gap),
		loadBefore,
		loadAfter: load1(),
		...(traced ? { trace: traced } : {}),
	};
}

/** The first, online visit (the service worker installs); then the engine cache gets `form`. */
async function prepare(/** @type {Form} */ form) {
	fs.rmSync(profileOf(form), { recursive: true, force: true });
	const ctx = await launch(form);
	await ctx.addInitScript(instruments, { probe: false });
	const page = ctx.pages()[0] ?? (await ctx.newPage());
	await page.goto(START);
	await scheduled(page);
	const key = `${ORIGIN}/${RUBY}`;
	const installed = () =>
		page.evaluate(
			async ([k, name]) =>
				navigator.serviceWorker.controller !== null &&
				(await caches.keys()).includes(name) &&
				!!(await (await caches.open(name)).match(k)),
			[key, ENGINE_CACHE],
		);
	for (const t0 = Date.now(); !(await installed()); await page.waitForTimeout(500))
		if (Date.now() - t0 > TIMEOUT_MS)
			throw new Error(`${form}: the service worker did not install`);
	const type = await page.evaluate(
		async ([k, f, published, name]) => {
			const cache = await caches.open(name);
			const type = (await cache.match(k))?.headers.get('content-type') ?? '';
			if (f === 'gzip' && !type.startsWith('application/gzip')) {
				const gz = await (await fetch(published, { cache: 'no-store' })).arrayBuffer();
				await cache.put(k, new Response(gz, { headers: { 'Content-Type': 'application/gzip' } }));
			}
			if (f === 'wasm' && !type.startsWith('application/wasm')) {
				const gz = /** @type {ReadableStream} */ ((await cache.match(k))?.body);
				const raw = await new Response(
					gz.pipeThrough(new DecompressionStream('gzip')),
				).arrayBuffer();
				await cache.put(k, new Response(raw, { headers: { 'Content-Type': 'application/wasm' } }));
			}
			return (await cache.match(k))?.headers.get('content-type') ?? null;
		},
		[key, form, `${ORIGIN}/__spike/${path.basename(RUBY)}`, ENGINE_CACHE],
	);
	await ctx.close();
	return type;
}

/** What the profile stores, from a page of `--device`, and its folders on disk (Chromium's names). */
async function storage(/** @type {Form} */ form) {
	const ctx = await launch(form);
	const page = ctx.pages()[0] ?? (await ctx.newPage());
	await page.goto(`${ORIGIN}/`);
	const inPage = await page.evaluate(async () => {
		/** @type {Record<string, { entries: number, bytes: number }>} */
		const caches_ = {};
		for (const name of await caches.keys()) {
			const c = await caches.open(name);
			const keys = await c.keys();
			let bytes = 0;
			for (const k of keys) bytes += (await (await c.match(k))?.arrayBuffer())?.byteLength ?? 0;
			caches_[name] = { entries: keys.length, bytes };
		}
		return { estimate: await navigator.storage.estimate(), caches: caches_ };
	});
	await ctx.close();
	const du = (/** @type {string} */ rel) => {
		try {
			const p = path.join(profileOf(form), rel);
			return Number(execFileSync('du', ['-sb', p], { encoding: 'utf8' }).split('\t')[0]);
		} catch {
			return null;
		}
	};
	const onDisk = {
		profile: du('.'),
		cacheStorage: du('Default/Service Worker/CacheStorage'),
		codeCacheWasm: du('Default/Code Cache/wasm'),
		httpCache: du('Default/Cache'),
	};
	return { ...inPage, onDisk };
}

const median = (/** @type {number[]} */ xs) => {
	const s = [...xs].sort((a, b) => a - b);
	return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2;
};
const log = (/** @type {string} */ s) =>
	console.log(`[spike ${new Date().toISOString().slice(11, 19)}] ${s}`);

const version = await browserType.launch().then(async (b) => [b.version(), await b.close()][0]);
/** @type {Record<string, any>} */
const result = {
	when: new Date().toISOString(),
	browser: `${opt.browser} ${version}`,
	device: opt.device,
	sample: opt.sample,
	probe: opt.probe,
	cpus: os.cpus().length,
	ruby: { path: manifest.ruby.path, bytes: manifest.ruby.bytes, rawBytes: manifest.ruby.rawBytes },
	...{ prepared: {}, warmup: {}, storage: {}, storageAfterRuns: {}, visits: [], summary: {} },
};
log(`${result.browser}, ${opt.device}, ${opt.sample}, work dir ${work}`);
for (const form of FORMS) {
	result.prepared[form] = await prepare(form);
	result.warmup[form] = await visit(form);
	result.storage[form] = await storage(form);
	log(`${form}: ${result.prepared[form]}; warm-up ${result.warmup[form].firstScheduleMs} ms`);
}
for (let i = 0; i < RUNS; i++) {
	for (const form of i % 2 === 0 ? FORMS : [...FORMS].reverse()) {
		const v = await visit(form);
		result.visits.push({ run: i + 1, ...v });
		log(
			`run ${i + 1} ${form}: first schedule ${v.firstScheduleMs} ms, boot ${v.boot?.totalMs} ms, ` +
				`boot long tasks ${JSON.stringify(v.bootLongTasks)}, load ${v.loadBefore}`,
		);
	}
}
if (RUNS > 0) for (const form of FORMS) result.storageAfterRuns[form] = await storage(form);
if (opt.trace) {
	for (const form of FORMS) {
		const v = await visit(form, path.join(work, `trace-${opt.browser}-${form}.json`));
		result.visits.push({ run: 'trace', ...v });
		log(`trace ${form}: ${JSON.stringify(v.trace)}`);
	}
}
for (const form of FORMS) {
	const vs = result.visits.filter((/** @type {any} */ v) => v.form === form && v.run !== 'trace');
	const stat = (/** @type {(v: any) => number | null | undefined} */ f) => {
		const xs = vs.map(f).filter((/** @type {unknown} */ x) => typeof x === 'number');
		return xs.length ? { median: median(xs), min: Math.min(...xs), max: Math.max(...xs) } : null;
	};
	result.summary[form] = {
		firstScheduleMs: stat((v) => v.firstScheduleMs),
		engineReadyMs: stat((v) => v.engineReadyMs),
		bootTotalMs: stat((v) => v.boot?.totalMs),
		bootLongTaskCount: stat((v) => v.bootLongTasks.length),
		bootLongestTaskMs: stat((v) => v.bootLongestTaskMs),
		maxGapMs: stat((v) => v.maxGapMs),
		load: stat((v) => v.loadBefore),
	};
}
log(`summary ${JSON.stringify(result.summary)}`);
fs.mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true });
fs.writeFileSync(opt.out, `${JSON.stringify(result, null, 2)}\n`);
log(`wrote ${opt.out}`);
server.closeAllConnections();
server.close();
