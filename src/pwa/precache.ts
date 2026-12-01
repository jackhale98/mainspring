// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the service worker knows of its build and the decisions it makes, as pure functions
 * (phase-4.md 9.1, 13.1; ADR-0020 #4). `scripts/astro-sw.mjs` makes the `Precache` of the exact
 * build from `dist/` and bakes it into `sw.js`; `sw.ts` does the I/O around these functions.
 *
 * - **The list.** Every file of the build except `sw.js` and `version.json`: the pages (keyed by
 *   their URL ending in a slash), every `_astro` chunk and font (their names carry their content
 *   hash), icons, the web manifest, the engine `manifest.json` and the notices (no hash in their
 *   names, so each is checked against its SHA-256 when it is cached). The engine assets the
 *   engine manifest names (ruby, bundle, docs; ADR-0017) go to `engineCacheName(base)` by hashed
 *   names, checked by SHA-256 of the file as published (or of the uncompressed bytes when a server
 *   removed the gzip layer). In Chromium, ruby.wasm is kept uncompressed under its published URL,
 *   as `application/wasm` (`storesUncompressed`, `hasWasmCodeCache`; 9.3), unless that is over the
 *   quota (`isQuotaError`); WebKit keeps it as published.
 *   Every URL holds the base path (ADR-0006).
 * - **Routing** (`route`). Same-origin GET under the base only. Navigations to a page get the
 *   cached page with the search ignored (`/app?sample=…` opens the shell); this build's files are
 *   cache-first, and any `_astro` file (its name is its content) is looked for in every app cache
 *   of the base, so a tab still on an older build finds its own chunks; the engine
 *   `manifest.json` comes from the cache of the build that asks (`?build=`, worker.ts), so a page
 *   never boots another build's engine; engine assets are cache-first, whatever the request's cache
 *   mode, and a request with `?recheck` (`RECHECK_PARAM`: the engine worker's retry after a failed
 *   SHA-256 check) goes to the network and replaces the entry; the web manifest is network-first. `version.json`, `sw.js`, other
 *   origins (`api.github.com`, the sign-in relay), other methods and anything else pass through
 *   untouched and are never cached.
 * - **Versioning** (`keptBuilds`, `staleCaches`, `staleEngineEntries`; review M1, L1; re-review
 *   B1, L1). Only the active worker tidies, and only while no newer worker installs or waits. The
 *   builds kept are this one and those of the open app windows under this base (`isAppPage`: the
 *   landing page and other projects' pages run no app code and say no build); while such a
 *   window's build is unknown (it has not said, messages.ts), nothing is deleted. A build newer
 *   than this one (`olderThan`, by the minute that ends a build id) is never deleted. Older app
 *   caches of this base go, and engine entries under this base that no kept or newer build names.
 *   Another base's caches on the same origin are never touched. This runs on activate (after a
 *   complete install verified this build's files) and whenever a page says its build.
 */
import { APP_CACHE_PREFIX, RECHECK_PARAM, type EngineCacheState } from './messages';

/** One engine asset of the build (engine/manifest.json), as sw.js caches and checks it. */
export interface EngineEntry {
	readonly role: 'ruby' | 'bundle' | 'docs';
	/** The URL path, base included: `/mainspring/engine/ruby.4b814fc9d135.wasm.gz`. */
	readonly url: string;
	/** SHA-256 (hex) of the file as published (gzip). */
	readonly sha256: string;
	/** SHA-256 (hex) of the uncompressed bytes (the engine manifest's `sha256`). */
	readonly rawSha256: string;
	/** Size as published. */
	readonly bytes: number;
}

/** The precache list of one build, baked into sw.js. */
export interface Precache {
	/** The build id (ADR-0012), e.g. `3f2a91bc-202611131402`. */
	readonly build: string;
	/** The base path with both slashes: `/` or `/mainspring/`. */
	readonly base: string;
	/** URL paths whose names carry their content hash (`_astro/`): cached as fetched. */
	readonly hashed: readonly string[];
	/** URL paths and SHA-256 of the files without a hash in their name, pages included. */
	readonly checked: readonly (readonly [url: string, sha256: string])[];
	readonly engine: readonly EngineEntry[];
	/** Bytes of the app files (`hashed` and `checked`) and of the engine assets, as published. */
	readonly bytes: { readonly app: number; readonly engine: number };
}

/** What the fetch handler does with one request. */
export type Route =
	/** Not the service worker's: the browser fetches it as if there were none. */
	| { readonly kind: 'pass' }
	/** A navigation to a page: the cached page, else the network. */
	| { readonly kind: 'page'; readonly key: string }
	/** A file of this build, or a hashed `_astro` file: the app caches, else the network. */
	| { readonly kind: 'app'; readonly key: string }
	/** The engine manifest of `build` (null: this worker's build): that build's app cache. */
	| { readonly kind: 'manifest'; readonly key: string; readonly build: string | null }
	/** An engine asset: the engine cache, else the network; `fresh` (`?recheck`): the network first, then replace. */
	| { readonly kind: 'engine'; readonly key: string; readonly fresh: boolean }
	/** The web manifest: the network, else the cache. */
	| { readonly kind: 'network-first'; readonly key: string };

/** The parts of a `Request` the routing reads. */
export interface RouteRequest {
	readonly url: string;
	readonly method: string;
	readonly mode: string;
	readonly cache: string;
}

/** The lookups `route` needs, made once per service worker (`routeTable`). */
export interface RouteTable {
	readonly origin: string;
	readonly base: string;
	/** Navigation paths (with and without the slash, `index.html`) to the page's cache key. */
	readonly pages: ReadonlyMap<string, string>;
	/** Every app cache key that is not a page. */
	readonly files: ReadonlySet<string>;
}

/** A hashed engine file name: `<name>.<12 hex>.<ext>`, directly in `<base>engine/`. */
const ENGINE_FILE = /^engine\/[A-Za-z0-9_-]+\.[0-9a-f]{12}\.[A-Za-z0-9.]+$/;

/** Whether a cache key is a page (its URL ends in a slash). */
export function isPage(url: string): boolean {
	return url.endsWith('/');
}

export function routeTable(p: Precache, origin: string): RouteTable {
	const pages = new Map<string, string>();
	const files = new Set<string>(p.hashed);
	for (const [url] of p.checked) {
		if (!isPage(url)) {
			files.add(url);
			continue;
		}
		pages.set(url, url);
		pages.set(`${url}index.html`, url);
		if (url.length > 1) pages.set(url.slice(0, -1), url);
	}
	return { origin, base: p.base, pages, files };
}

/** What to do with a request (module comment, "Routing"). */
export function route(req: RouteRequest, t: RouteTable): Route {
	if (req.method !== 'GET') return PASS;
	let u: URL;
	try {
		u = new URL(req.url);
	} catch {
		return PASS;
	}
	if (u.origin !== t.origin) return PASS;
	const path = u.pathname;
	if (req.mode === 'navigate') {
		const key = t.pages.get(path);
		return key === undefined ? PASS : { kind: 'page', key };
	}
	if (!path.startsWith(t.base)) return PASS;
	const rel = path.slice(t.base.length);
	if (rel === 'version.json' || rel === 'sw.js') return PASS;
	if (ENGINE_FILE.test(rel)) {
		return { kind: 'engine', key: path, fresh: u.searchParams.has(RECHECK_PARAM) };
	}
	if (rel === 'manifest.webmanifest') return { kind: 'network-first', key: path };
	if (rel === 'engine/manifest.json') {
		return { kind: 'manifest', key: path, build: u.searchParams.get('build') };
	}
	if (t.files.has(path) || rel.startsWith('_astro/')) return { kind: 'app', key: path };
	return PASS;
}

const PASS: Route = { kind: 'pass' };

/** Every app cache key of the build: the pages and the files. */
export function appKeys(p: Precache): string[] {
	return [...p.hashed, ...p.checked.map(([url]) => url)];
}

/**
 * The builds whose caches stay: this worker's and those of the open windows (`reported`: window
 * client id to the build it said). Null while a window has not said its build: keep everything.
 */
export function keptBuilds(
	own: string,
	windows: readonly string[],
	reported: ReadonlyMap<string, string>,
): Set<string> | null {
	const keep = new Set([own]);
	for (const id of windows) {
		const b = reported.get(id);
		if (b === undefined) return null;
		keep.add(b);
	}
	return keep;
}

/** The build of an app cache of this base, or null for any other cache. */
export function cacheBuild(name: string, base: string): string | null {
	const prefix = APP_CACHE_PREFIX + base;
	if (!name.startsWith(prefix)) return null;
	const build = name.slice(prefix.length);
	return build === '' || build.includes('/') ? null : build;
}

/** The minute a build was made: its id ends in `yyyymmddhhmm` (ADR-0012); null for `dev`. */
export function buildTime(id: string): string | null {
	return /-(\d{12})$/.exec(id)?.[1] ?? null;
}

/** Whether build `a` is known to be older than build `b`. */
export function olderThan(a: string, b: string): boolean {
	const x = buildTime(a);
	const y = buildTime(b);
	return x !== null && y !== null && x < y;
}

/** Whether a window at `path` runs the app: an app page under `base`, which says its build. */
export function isAppPage(path: string, base: string): boolean {
	return path === `${base}app` || path.startsWith(`${base}app/`);
}

/**
 * The app caches of this base to delete: those of builds not kept and older than `own`. A newer
 * build's cache may be one a worker installs or waits with. Other bases' caches are left.
 */
export function staleCaches(
	names: readonly string[],
	keep: ReadonlySet<string>,
	base: string,
	own: string,
): string[] {
	return names.filter((n) => {
		const b = cacheBuild(n, base);
		return b !== null && !keep.has(b) && olderThan(b, own);
	});
}

/** The engine entries (URL paths) to delete: under this base and named by no kept build. */
export function staleEngineEntries(
	cached: readonly string[],
	named: ReadonlySet<string>,
	base: string,
): string[] {
	return cached.filter((url) => url.startsWith(`${base}engine/`) && !named.has(url));
}

/** The engine asset URL paths a cached engine `manifest.json` names, or null when it cannot be read. */
export function engineUrls(json: unknown, base: string): string[] | null {
	if (typeof json !== 'object' || json === null) return null;
	const m = json as Record<string, { path?: unknown } | undefined>;
	const urls: string[] = [];
	for (const role of ['ruby', 'bundle', 'docs']) {
		const path = m[role]?.path;
		if (typeof path === 'string') urls.push(`${base}engine/${path}`);
		else if (role !== 'docs') return null;
	}
	return urls;
}

/** The keys of `want` that `have` lacks. */
export function missing(want: readonly string[], have: Iterable<string>): string[] {
	const got = new Set(have);
	return want.filter((k) => !got.has(k));
}

/** The 12-hex-digit hash in a hashed engine file name, or null. */
export function hash12(url: string): string | null {
	return /\.([0-9a-f]{12})\.[^/]*$/.exec(url)?.[1] ?? null;
}

/**
 * The cached engine's hashes for the `status` message (messages.ts): null unless the build names
 * a ruby and a bundle asset; `docs` is null when it names no docs asset.
 */
export function engineState(p: Precache): EngineCacheState | null {
	const of = (role: EngineEntry['role']) => {
		const e = p.engine.find((x) => x.role === role);
		return e ? hash12(e.url) : null;
	};
	const ruby = of('ruby');
	const bundle = of('bundle');
	return ruby && bundle ? { ruby, bundle, docs: of('docs') } : null;
}

/** Whether bytes start with the gzip magic. */
export function isGzip(b: Uint8Array): boolean {
	return b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;
}

/** The SHA-256 an engine asset's fetched bytes must have: the gzip file's, or the raw bytes'. */
export function expectedEngineSha(e: EngineEntry, fetched: Uint8Array): string {
	return isGzip(fetched) ? e.sha256 : e.rawSha256;
}

/** What the service worker knows of the browser it runs in (`navigator` in its scope). */
export interface BrowserIdentity {
	readonly userAgent: string;
	/** `navigator.userAgentData.brands`: User-Agent Client Hints, which only Chromium has. */
	readonly brands?: readonly { readonly brand: string }[];
}

/**
 * Whether the browser keeps a wasm code cache, so that ruby.wasm is worth keeping uncompressed
 * (phase-4.md 9.3, 9.4; the user, 2026-12-01, T12 review L1): Chromium (V8) only. WebKit has no wasm
 * code cache, and there the uncompressed copy would cost about 21 MB for nothing.
 *
 * Why this test: the code cache cannot be detected as a feature (`compileStreaming` exists in WebKit
 * too, and nothing tells whether a compile was cached), so the engine is identified instead.
 * - **Client Hints first.** `userAgentData` exists only in Chromium (90 and later), in pages and in
 *   workers, and its brands name "Chromium" in Chrome, Edge, Opera, Samsung Internet and the rest; a
 *   page cannot change them, unlike the user agent string.
 * - **The user agent string otherwise** (a Chromium before 90, or one whose brands leave Chromium
 *   out): `Chrome/<n>` (`HeadlessChrome/` included), but never on iOS, where every browser is WebKit
 *   whatever it calls itself (Chrome is `CriOS`, Firefox `FxiOS`, Edge `EdgiOS`; an iPad says
 *   `Macintosh` and no `Chrome/`), and not the old EdgeHTML Edge, whose string has `Chrome/` and
 *   `Edge/`. Firefox has neither marker and is left out, like WebKit.
 * A wrong "no" costs only the code cache; a wrong "yes" costs only the larger entry. Either way the
 * engine boots: the worker takes any form (src/engine/manifest.ts).
 */
export function hasWasmCodeCache(b: BrowserIdentity): boolean {
	if (b.brands?.some((x) => x.brand === 'Chromium')) return true;
	const ua = b.userAgent;
	if (/\b(?:iPhone|iPad|iPod)\b|\b(?:CriOS|FxiOS|EdgiOS)\//.test(ua)) return false;
	return /Chrome\/\d/.test(ua) && !/\bEdge\/\d/.test(ua);
}

/**
 * Whether the engine cache keeps an asset uncompressed (phase-4.md 9.3): ruby.wasm, as
 * `application/wasm` (`WASM_HEADERS`), which `WebAssembly.compileStreaming` takes and Chromium's
 * code cache attaches to, and only where there is a code cache (`hasWasmCodeCache`). The bundle and
 * docs, and ruby.wasm in WebKit, stay as published.
 */
export function storesUncompressed(e: Pick<EngineEntry, 'role'>, codeCache: boolean): boolean {
	return codeCache && e.role === 'ruby';
}

/** The headers of an uncompressed ruby.wasm in the engine cache. */
export const WASM_HEADERS: Readonly<Record<string, string>> = Object.freeze({
	'Content-Type': 'application/wasm',
});

/** Whether a content type is wasm's, the only one `WebAssembly.compileStreaming` takes. */
export function isWasmType(type: string | null): boolean {
	return (type ?? '').split(';')[0]!.trim().toLowerCase() === 'application/wasm';
}

/**
 * The form a cached ruby.wasm is to be put in again at the next install, or null to keep it:
 * - `uncompressed`: Chromium, and the entry is as published (an older build, T11, kept it so, or a
 *   write was over the quota, `isQuotaError`, and the next install tries once more);
 * - `published`: WebKit, and a T12 build kept it uncompressed: it goes back to the published file.
 */
export function convertTo(
	e: Pick<EngineEntry, 'role'>,
	cachedType: string | null,
	codeCache: boolean,
): 'uncompressed' | 'published' | null {
	if (e.role !== 'ruby') return null;
	const want = storesUncompressed(e, codeCache);
	if (want === isWasmType(cachedType)) return null;
	return want ? 'uncompressed' : 'published';
}

/** Whether a failed `Cache.put` was over the storage quota. */
export function isQuotaError(error: unknown): boolean {
	return (
		typeof error === 'object' &&
		error !== null &&
		(error as { name?: unknown }).name === 'QuotaExceededError'
	);
}
