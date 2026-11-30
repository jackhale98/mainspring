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
 *   engine manifest names (ruby, bundle, docs; ADR-0017) go to `ENGINE_CACHE` under their hashed
 *   names, checked by SHA-256 of the file as published (or of the uncompressed bytes when a server
 *   removed the gzip layer). Every URL holds the base path (ADR-0006).
 * - **Routing** (`route`). Same-origin GET under the base only. Navigations to a page get the
 *   cached page with the search ignored (`/app?sample=…` opens the shell); this build's files are
 *   cache-first, the engine `manifest.json` included, so a page always boots the engine of its own
 *   build; engine assets are cache-first, and a request with `cache: 'reload'` (the engine worker's
 *   retry after a failed SHA-256 check, worker.ts) goes to the network and replaces the entry; the
 *   web manifest is network-first. `version.json`, `sw.js`, other origins (`api.github.com`, the
 *   sign-in relay), other methods and anything else pass through untouched and are never cached.
 * - **Versioning** (`staleCaches`, `staleEngineEntries`). On activate every app cache but this
 *   build's goes; engine entries this build does not name go, after this build's were verified
 *   (the install checks each one, and an activate only follows a complete install).
 */
import { APP_CACHE_PREFIX, type EngineCacheState } from './messages';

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
	/** A file of this build: the app cache, else the network. */
	| { readonly kind: 'app'; readonly key: string }
	/** An engine asset: `ENGINE_CACHE`, else the network; `fresh`: the network first, then replace. */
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
	if (ENGINE_FILE.test(rel)) return { kind: 'engine', key: path, fresh: req.cache === 'reload' };
	if (rel === 'manifest.webmanifest') return { kind: 'network-first', key: path };
	if (t.files.has(path)) return { kind: 'app', key: path };
	return PASS;
}

const PASS: Route = { kind: 'pass' };

/** Every app cache key of the build: the pages and the files. */
export function appKeys(p: Precache): string[] {
	return [...p.hashed, ...p.checked.map(([url]) => url)];
}

/** The caches to delete on activate: every app cache that is not this build's. */
export function staleCaches(names: readonly string[], build: string): string[] {
	const own = APP_CACHE_PREFIX + build;
	return names.filter((n) => n.startsWith(APP_CACHE_PREFIX) && n !== own);
}

/** The engine cache entries (URL paths) to delete on activate: those this build does not name. */
export function staleEngineEntries(cached: readonly string[], p: Precache): string[] {
	const keep = new Set(p.engine.map((e) => e.url));
	return cached.filter((url) => !keep.has(url));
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
