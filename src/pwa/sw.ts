// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The service worker (phase-4.md 9.1, 9.4; ADR-0020 #4; ADR-0012 #6), hand-written, no Workbox.
 * `scripts/astro-sw.mjs` bundles it after each build into `<base>sw.js` with the build's precache
 * list (`__SW_PRECACHE__`, precache.ts); the page registers it with scope `<base>` after the first
 * schedule result (lib/app/pwa-register.ts). The decisions are precache.ts's pure functions; this
 * file is their I/O.
 *
 * - **Install.** Fills `appCacheName(build)` with every page and file of the build and
 *   `ENGINE_CACHE` with the engine assets this build names. A file another build cached already
 *   (same hashed name) is copied, not fetched. Files without a hash in their name and the engine
 *   assets are checked by SHA-256 against the list, so a cache never holds another build's page
 *   or a damaged download: a mismatch fails the install, and the worker that serves now stays.
 *   A new worker then waits: the page shows "New version · Reload" and sends `skip-waiting`.
 * - **Activate.** Deletes the other builds' app caches and the engine entries this build does
 *   not name (its own were verified by the install), claims the open pages and tells them its
 *   `status`.
 * - **Fetch.** As `route` says. Nothing cross-origin, nothing but GET, never `version.json`.
 * - **Messages** (messages.ts). `skip-waiting`; `status`, answered to the asking page.
 */
import { appCacheName, ENGINE_CACHE, isToServiceWorker, type FromServiceWorker } from './messages';
import {
	appKeys,
	engineState,
	expectedEngineSha,
	missing,
	route,
	routeTable,
	staleCaches,
	staleEngineEntries,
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
interface MessagePort {
	postMessage(m: FromServiceWorker): void;
}
interface ExtendableMessageEvent extends ExtendableEvent {
	readonly data: unknown;
	readonly source: MessagePort | null;
}
interface Scope {
	readonly location: Location;
	readonly clients: {
		claim(): Promise<void>;
		matchAll(o: { includeUncontrolled: boolean; type: 'window' }): Promise<MessagePort[]>;
	};
	skipWaiting(): Promise<void>;
	addEventListener(type: 'install' | 'activate', f: (e: ExtendableEvent) => void): void;
	addEventListener(type: 'fetch', f: (e: FetchEvent) => void): void;
	addEventListener(type: 'message', f: (e: ExtendableMessageEvent) => void): void;
}

const sw = self as unknown as Scope;
const P = __SW_PRECACHE__;
const APP = appCacheName(P.build);
const table = routeTable(P, sw.location.origin);
const engineByUrl = new Map(P.engine.map((e) => [e.url, e]));
/** Files that may be put back from the network: their name is their content. */
const hashed = new Set(P.hashed);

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

/** Fetches an engine asset and checks it; null when it is not the bytes this build names. */
async function verifiedEngine(e: EngineEntry, cache: RequestCache): Promise<Response | null> {
	const r = await fetchOk(e.url, cache);
	const bytes = await r.arrayBuffer();
	const ok = (await sha256(bytes)) === expectedEngineSha(e, new Uint8Array(bytes));
	return ok ? copy(r, bytes) : null;
}

async function install(): Promise<void> {
	const app = await caches.open(APP);
	const engine = await caches.open(ENGINE_CACHE);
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
		if (await engine.match(e.url)) return;
		// The engine worker's download is usually in the HTTP cache; a damaged copy there is passed by.
		const r = (await verifiedEngine(e, 'default')) ?? (await verifiedEngine(e, 'reload'));
		if (!r) throw new Error(`engine asset failed its check: ${e.url}`);
		await engine.put(e.url, r);
	});
}

const pathOf = (r: Request): string => new URL(r.url).pathname;

async function activate(): Promise<void> {
	await Promise.all(staleCaches(await caches.keys(), P.build).map((n) => caches.delete(n)));
	const engine = await caches.open(ENGINE_CACHE);
	const entries = new Map((await engine.keys()).map((r) => [pathOf(r), r]));
	for (const url of staleEngineEntries([...entries.keys()], P))
		await engine.delete(entries.get(url)!);
	await sw.clients.claim();
	const s = await status();
	for (const c of await sw.clients.matchAll({ includeUncontrolled: true, type: 'window' })) {
		c.postMessage(s);
	}
}

/** Both caches complete: "Ready to work offline" (messages.ts). */
async function status(): Promise<FromServiceWorker> {
	const app = (await (await caches.open(APP)).keys()).map(pathOf);
	const engine = (await (await caches.open(ENGINE_CACHE)).keys()).map(pathOf);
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

/** Cache, else network; a network answer for a key of this build is put back. */
async function cacheFirst(
	name: string,
	key: string,
	req: Request,
	keep: boolean,
): Promise<Response> {
	const cache = await caches.open(name);
	const hit = await cache.match(key);
	if (hit) return hit;
	const r = await fetch(req);
	if (keep && r.ok) await cache.put(key, r.clone());
	return r;
}

/** An engine asset: the cache first, or the network first after a failed check (`fresh`). */
async function engineAsset(e: FetchEvent, key: string, fresh: boolean): Promise<Response> {
	const entry = engineByUrl.get(key);
	const cache = await caches.open(ENGINE_CACHE);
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
			clone.arrayBuffer().then(async (bytes) => {
				if ((await sha256(bytes)) === expectedEngineSha(entry, new Uint8Array(bytes))) {
					await cache.put(key, copy(clone, bytes));
				}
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
			return e.respondWith(cacheFirst(APP, r.key, e.request, false));
		case 'app':
			return e.respondWith(cacheFirst(APP, r.key, e.request, hashed.has(r.key)));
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
	if (to) e.waitUntil(status().then((s) => to.postMessage(s)));
});
