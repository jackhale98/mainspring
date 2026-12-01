// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The service worker (phase-4.md 9.1, 9.4; ADR-0020 #4; ADR-0012 #6), hand-written, no Workbox.
 * `scripts/astro-sw.mjs` bundles it after each build into `<base>sw.js` with the build's precache
 * list (`__SW_PRECACHE__`, precache.ts); the page registers it with scope `<base>` after the first
 * schedule result (lib/app/pwa-register.ts). The decisions are precache.ts's pure functions; this
 * file is their I/O.
 *
 * - **Install.** Fills `appCacheName(build, base)` with every page and file of the build and
 *   `engineCacheName(base)` with the engine assets this build names. A file another build cached already
 *   (same hashed name) is copied, not fetched. Files without a hash in their name and the engine
 *   assets are checked by SHA-256 against the list, so a cache never holds another build's page
 *   or a damaged download: a mismatch fails the install, and the worker that serves now stays.
 *   A new worker then waits: the page shows "New version · Reload" and sends `skip-waiting`.
 * - **The engine cache's ruby.wasm** (phase-4.md 9.3, adopted by the user on 2026-12-01). In
 *   Chromium (`hasWasmCodeCache`), once its published file checks out, ruby.wasm goes in
 *   uncompressed, as `application/wasm`, so the engine worker compiles it as it streams and the code
 *   cache serves the compile on later visits. WebKit has no wasm code cache and keeps the published
 *   file (the user, T12 review L1). An entry in the other form is put in again at the next install
 *   (`convertTo`). A write over the quota keeps the published file instead (9.4): the worker gunzips
 *   it as before.
 * - **Activate.** Claims the open pages, tidies (below) and tells the pages its `status`.
 * - **Tidy** (review M1; re-review B1, L1). Each app page says its build with `status`; a build's
 *   app cache, and the engine entries its manifest names, stay while a window of that build is open,
 *   so a tab still on an older build keeps its own files. While an app window's build is unknown
 *   (it has not said, or this worker restarted and forgot), nothing is deleted. Only the active
 *   worker tidies, and not while a newer one installs or waits; a newer build is never deleted.
 *   Only this base's caches are touched (L1).
 * - **Repair** (re-review B1). A `status` that finds this build's caches incomplete fills them again
 *   as the install did, then tells the windows.
 * - **Fetch.** As `route` says. Nothing cross-origin, nothing but GET, never `version.json`. An
 *   engine `manifest.json` asked for another build than this one, and not cached, is refused (503):
 *   a page never boots another build's engine.
 * - **Messages** (messages.ts). `skip-waiting`; `status`, answered to the asking page.
 */
import {
	appCacheName,
	engineCacheName,
	isToServiceWorker,
	type FromServiceWorker,
} from './messages';
import {
	appKeys,
	cacheBuild,
	engineState,
	engineUrls,
	convertTo,
	expectedEngineSha,
	hasWasmCodeCache,
	isAppPage,
	isGzip,
	isQuotaError,
	keptBuilds,
	missing,
	olderThan,
	route,
	routeTable,
	staleCaches,
	staleEngineEntries,
	storesUncompressed,
	WASM_HEADERS,
	type EngineEntry,
	type Precache,
} from './precache';

declare const __SW_PRECACHE__: Precache;

/** The parts of the service worker global scope used here (the project's TS lib is DOM). */
interface ExtendableEvent extends Event {
	waitUntil(p: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
	readonly request: Request;
	respondWith(r: Promise<Response>): void;
}
interface Client {
	readonly id: string;
	readonly url: string;
	postMessage(m: FromServiceWorker): void;
}
interface ExtendableMessageEvent extends ExtendableEvent {
	readonly data: unknown;
	readonly source: Client | null;
}
interface Scope {
	readonly location: Location;
	readonly navigator: {
		readonly userAgent: string;
		/** User-Agent Client Hints: Chromium only (precache.ts `hasWasmCodeCache`). */
		readonly userAgentData?: { readonly brands?: readonly { readonly brand: string }[] };
	};
	readonly registration: { readonly installing: unknown; readonly waiting: unknown };
	readonly clients: {
		claim(): Promise<void>;
		matchAll(o: { includeUncontrolled: boolean; type: 'window' }): Promise<Client[]>;
	};
	skipWaiting(): Promise<void>;
	addEventListener(type: 'install' | 'activate', f: (e: ExtendableEvent) => void): void;
	addEventListener(type: 'fetch', f: (e: FetchEvent) => void): void;
	addEventListener(type: 'message', f: (e: ExtendableMessageEvent) => void): void;
}

const sw = self as unknown as Scope;
const P = __SW_PRECACHE__;
const APP = appCacheName(P.build, P.base);
const ENGINE = engineCacheName(P.base);
const table = routeTable(P, sw.location.origin);
const engineByUrl = new Map(P.engine.map((e) => [e.url, e]));
/** Whether ruby.wasm is kept uncompressed here: a browser with a wasm code cache (Chromium). */
const CODE_CACHE = hasWasmCodeCache({
	userAgent: sw.navigator.userAgent,
	...(sw.navigator.userAgentData?.brands ? { brands: sw.navigator.userAgentData.brands } : {}),
});
/** Files that may be put back from the network: their name is their content. */
const hashed = new Set(P.hashed);
/** The build each window said it runs; forgotten when the worker stops, which keeps everything. */
const reported = new Map<string, string>();

async function sha256(b: ArrayBuffer | Uint8Array): Promise<string> {
	const d = await crypto.subtle.digest('SHA-256', b as BufferSource);
	return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Runs `f` over `items`, `n` at a time. */
async function pool<T>(items: readonly T[], n: number, f: (t: T) => Promise<void>): Promise<void> {
	let next = 0;
	const run = async (): Promise<void> => {
		while (next < items.length) await f(items[next++] as T);
	};
	await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

async function fetchOk(url: string, cache: RequestCache): Promise<Response> {
	const r = await fetch(url, { cache });
	if (!r.ok) throw new Error(`${r.status} ${url}`);
	return r;
}

/**
 * A plain response with `bytes`: no `redirected` flag, which a navigation would refuse, and no
 * encoding or length of the transfer, since `bytes` are already decoded.
 */
function copy(r: Response, bytes: ArrayBuffer): Response {
	const headers = new Headers(r.headers);
	headers.delete('content-encoding');
	headers.delete('content-length');
	return new Response(bytes, { status: 200, statusText: 'OK', headers });
}

/** An engine asset's bytes with the response they came in, once they are the bytes this build names. */
interface Checked {
	readonly r: Response;
	readonly bytes: ArrayBuffer;
}

/** Reads and checks an engine asset's response; null when its bytes are not this build's. */
async function checkedEngine(e: EngineEntry, r: Response): Promise<Checked | null> {
	const bytes = await r.arrayBuffer();
	const ok = (await sha256(bytes)) === expectedEngineSha(e, new Uint8Array(bytes));
	return ok ? { r, bytes } : null;
}

const fetchedEngine = async (e: EngineEntry, cache: RequestCache): Promise<Checked | null> =>
	checkedEngine(e, await fetchOk(e.url, cache));

/** The published file, checked; the HTTP cache first, where the engine worker's download usually is. */
const publishedEngine = async (e: EngineEntry): Promise<Checked | null> =>
	(await fetchedEngine(e, 'default')) ?? (await fetchedEngine(e, 'reload'));

/** ruby.wasm uncompressed, typed `application/wasm` (phase-4.md 9.3). */
async function uncompressed(bytes: ArrayBuffer): Promise<Response> {
	const raw = isGzip(new Uint8Array(bytes))
		? await new Response(
				new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
			).arrayBuffer()
		: bytes;
	return new Response(raw, { status: 200, statusText: 'OK', headers: WASM_HEADERS });
}

/**
 * Puts a checked engine asset in the engine cache (phase-4.md 9.3, 9.4). In Chromium, ruby.wasm goes
 * in uncompressed, as `application/wasm`, which the engine worker compiles as it streams, so the
 * code cache serves the compile on later visits; the rest, and ruby.wasm in WebKit (no code cache),
 * goes in as fetched. When the larger write is over the quota, the published file goes in instead:
 * the worker then gunzips it as before, without the code cache, and the app still opens offline.
 */
async function putEngine(cache: Cache, e: EngineEntry, c: Checked): Promise<void> {
	if (!storesUncompressed(e, CODE_CACHE)) return cache.put(e.url, copy(c.r, c.bytes));
	try {
		await cache.put(e.url, await uncompressed(c.bytes));
	} catch (error) {
		if (!isQuotaError(error)) throw error;
		await cache.put(e.url, copy(c.r, c.bytes));
	}
}

async function install(): Promise<void> {
	const app = await caches.open(APP);
	const engine = await caches.open(ENGINE);
	await pool(P.hashed, 6, async (url) => {
		const old = await caches.match(url);
		await app.put(url, old ?? (await fetchOk(url, 'default')));
	});
	await pool(P.checked, 6, async ([url, want]) => {
		const r = await fetchOk(url, 'no-cache');
		const bytes = await r.arrayBuffer();
		if ((await sha256(bytes)) !== want) throw new Error(`not this build's ${url}`);
		await app.put(url, copy(r, bytes));
	});
	await pool(P.engine, 2, async (e) => {
		const have = await engine.match(e.url);
		if (have) {
			// ruby.wasm in the other form than this browser keeps (`convertTo`) is put in again. Best
			// effort: the entry as it is still boots the engine, and the next install tries again.
			const to = convertTo(e, have.headers.get('content-type'), CODE_CACHE);
			// Uncompressed (Chromium): from the entry's own bytes, once they check out.
			const c =
				to === 'uncompressed'
					? await checkedEngine(e, have).catch(() => null)
					: // Published (WebKit, after a T12 build): the published file itself, so the entry is
						// again the bytes the precache list names; offline, the entry stays as it is.
						to === 'published'
						? await publishedEngine(e).catch(() => null)
						: null;
			if (c) await putEngine(engine, e, c).catch(() => undefined);
			return;
		}
		// A damaged copy in the HTTP cache is passed by (`publishedEngine`).
		const c = await publishedEngine(e);
		if (!c) throw new Error(`engine asset failed its check: ${e.url}`);
		await putEngine(engine, e, c);
	});
}

const pathOf = (r: Request): string => new URL(r.url).pathname;

async function activate(): Promise<void> {
	await sw.clients.claim();
	await tidy();
	await broadcast();
}

const urlPath = (c: Client): string => new URL(c.url).pathname;

/** The windows under this base (another project's pages on the origin are none of its business). */
async function windows(): Promise<Client[]> {
	const all = await sw.clients.matchAll({ includeUncontrolled: true, type: 'window' });
	return all.filter((c) => urlPath(c).startsWith(P.base));
}

/** Tells every window under this base the status (re-review L2). */
async function broadcast(): Promise<void> {
	const s = await status();
	for (const c of await windows()) c.postMessage(s);
}

/** A worker installs or waits: it is filling caches, which nothing may tidy away (re-review B1). */
const settled = (): boolean => !sw.registration.installing && !sw.registration.waiting;

let repairing: Promise<void> | null = null;

/**
 * This build's caches lost something (cleared, or deleted by another worker): fill them again as
 * the install did, then tell the windows. One at a time; a failure leaves them as they are.
 */
function repair(): Promise<void> {
	if (repairing || !settled()) return repairing ?? Promise.resolve();
	repairing = install()
		.then(broadcast, () => undefined)
		.finally(() => (repairing = null));
	return repairing;
}

/** Deletes what no open page needs (module comment, "Tidy"). */
async function tidy(): Promise<void> {
	if (!settled()) return;
	const all = await windows();
	const ids = all.map((c) => c.id);
	for (const id of [...reported.keys()]) if (!ids.includes(id)) reported.delete(id);
	// Only app pages say their build; the landing page and the like hold nothing back (re-review L1).
	const apps = all.filter((c) => isAppPage(urlPath(c), P.base)).map((c) => c.id);
	const keep = keptBuilds(P.build, apps, reported);
	if (!keep) return;
	const names = await caches.keys();
	const manifestOf = async (b: string): Promise<string[] | null> => {
		const m = await (
			await caches.open(appCacheName(b, P.base))
		).match(`${P.base}engine/manifest.json`);
		return m ? engineUrls(await m.json().catch(() => null), P.base) : null;
	};
	const named = new Set(P.engine.map((e) => e.url));
	for (const b of keep) {
		if (b === P.build) continue;
		const urls = await manifestOf(b);
		// What that build's engine needs is not known: keep every engine entry.
		if (!urls) return;
		for (const u of urls) named.add(u);
	}
	// A newer build's engine stays too (a later install fetches what a partial one lacks).
	for (const b of names.map((n) => cacheBuild(n, P.base))) {
		if (b !== null && olderThan(P.build, b))
			for (const u of (await manifestOf(b)) ?? []) named.add(u);
	}
	await Promise.all(staleCaches(names, keep, P.base, P.build).map((n) => caches.delete(n)));
	const engine = await caches.open(ENGINE);
	for (const r of await engine.keys()) {
		if (staleEngineEntries([pathOf(r)], named, P.base).length > 0) await engine.delete(r);
	}
}

/** Both caches complete: "Ready to work offline" (messages.ts). */
async function status(): Promise<FromServiceWorker> {
	const app = (await (await caches.open(APP)).keys()).map(pathOf);
	const engine = (await (await caches.open(ENGINE)).keys()).map(pathOf);
	const appDone = missing(appKeys(P), app).length === 0;
	const engineDone =
		missing(
			P.engine.map((e) => e.url),
			engine,
		).length === 0;
	return {
		type: 'status',
		build: P.build,
		offlineReady: appDone && engineDone,
		engine: engineDone ? engineState(P) : null,
	};
}

/**
 * This build's cache, then (for a hashed `_astro` file, whose name is its content) any cache, else
 * the network; a network answer for a hashed file of this build is put back.
 */
async function cacheFirst(key: string, req: Request): Promise<Response> {
	const cache = await caches.open(APP);
	const hit =
		(await cache.match(key)) ??
		(key.startsWith(`${P.base}_astro/`) ? await caches.match(key) : undefined);
	if (hit) return hit;
	const r = await fetch(req);
	if (hashed.has(key) && r.ok) await cache.put(key, r.clone());
	return r;
}

/** The engine manifest of the asking page's build (module comment, "Fetch"). */
async function engineManifest(key: string, build: string | null, req: Request): Promise<Response> {
	const b = build ?? P.build;
	const hit = await (await caches.open(appCacheName(b, P.base))).match(key);
	if (hit) return hit;
	if (b === P.build) return fetch(req);
	return new Response(`This page runs build ${b}, which is not cached here: reload it.`, {
		status: 503,
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	});
}

/** An engine asset: the cache first, or the network first after a failed check (`fresh`). */
async function engineAsset(e: FetchEvent, key: string, fresh: boolean): Promise<Response> {
	const entry = engineByUrl.get(key);
	const cache = await caches.open(ENGINE);
	if (!fresh) {
		const hit = await cache.match(key);
		if (hit) return hit;
	}
	let r: Response;
	try {
		r = await fetch(e.request);
	} catch (error) {
		const hit = fresh ? await cache.match(key) : undefined;
		if (hit) return hit;
		throw error;
	}
	// Only this build's assets are kept, and only once their bytes check out.
	if (entry && r.ok) {
		const clone = r.clone();
		e.waitUntil(
			checkedEngine(entry, clone).then(async (c) => {
				if (c) await putEngine(cache, entry, c);
			}),
		);
	}
	return r;
}

async function networkFirst(key: string, req: Request): Promise<Response> {
	try {
		return await fetch(req);
	} catch (error) {
		const hit = await (await caches.open(APP)).match(key);
		if (hit) return hit;
		throw error;
	}
}

sw.addEventListener('install', (e) => e.waitUntil(install()));
sw.addEventListener('activate', (e) => e.waitUntil(activate()));

sw.addEventListener('fetch', (e) => {
	const r = route(e.request, table);
	switch (r.kind) {
		case 'pass':
			return;
		case 'page':
		case 'app':
			return e.respondWith(cacheFirst(r.key, e.request));
		case 'manifest':
			return e.respondWith(engineManifest(r.key, r.build, e.request));
		case 'engine':
			return e.respondWith(engineAsset(e, r.key, r.fresh));
		case 'network-first':
			return e.respondWith(networkFirst(r.key, e.request));
	}
});

sw.addEventListener('message', (e) => {
	const m = e.data;
	if (!isToServiceWorker(m)) return;
	if (m.type === 'skip-waiting') {
		e.waitUntil(sw.skipWaiting());
		return;
	}
	const to = e.source;
	if (!to) return;
	if (m.build !== undefined && typeof to.id === 'string') reported.set(to.id, m.build);
	// Answered after the tidy, so the status is what the caches hold; an incomplete own cache is
	// filled again (re-review B1: a cache lost any other way recovers).
	e.waitUntil(
		(async () => {
			await tidy();
			const s = await status();
			to.postMessage(s);
			if (!s.offlineReady) await repair();
		})(),
	);
});
