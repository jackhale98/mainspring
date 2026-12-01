// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The page and the service worker (phase-4.md 6.6, 9.1, 9.2, 9.4; ADR-0020 #4 to #6, ADR-0012
 * #6). Types, the cache names and message guards only (T3). T11 implements both sides: `sw.ts`
 * (the service worker, built by `scripts/astro-sw.mjs`) and `src/lib/app/pwa.svelte.ts` (the
 * page's `PwaState`). This module imports nothing, so both builds can include it.
 *
 * ## Contract
 *
 * - **Messages.** The page posts `ToServiceWorker` with `postMessage`: `skip-waiting` to
 *   `registration.waiting` (the update's Reload: the page then reloads on `controllerchange`),
 *   `status` to `navigator.serviceWorker.controller`. The service worker answers `status` to the
 *   asking client, and posts `status` to every client whenever `offlineReady` or `engine` changes.
 *   Each side ignores data its guard (`isToServiceWorker`, `isFromServiceWorker`) refuses.
 * - **Caches** (9.1). `appCacheName(build, base)` holds the pages, every `_astro` chunk, fonts, icons,
 *   the web manifest and the engine `manifest.json` of one build; `engineCacheName(base)` holds the
 *   engine assets by content-hashed name. Other builds' app caches, and engine entries no kept
 *   build names, are deleted after the new ones verify, once no page of those builds is open
 *   (contract notes, review M1). These names are kept across releases: a build must recognise the
 *   caches older builds made.
 * - **Never in the way.** The service worker answers same-origin GET only, never `api.github.com`
 *   or the sign-in relay; `version.json` is network-only; navigations get the cached shell with
 *   the search ignored. The worker's SHA-256 check of engine files stays the guard (manifest.ts).
 * - **Offline.** Messages work offline; `status` is how the page learns it can work offline.
 *
 * Contract notes (T3):
 * - `engine` holds the 12-hex-digit hashes of the cached file names (`ruby.<hash12>.wasm.gz`),
 *   null until every engine asset the current manifest names is cached and verified; `docs` is
 *   null when the manifest names no docs asset (ADR-0017). 6.6 says "the cached hashes".
 * - `offlineReady` is true once both caches are complete (9.1 "Ready to work offline").
 * - `build` is the service worker's build id (ADR-0012 #1), so the page can tell that an older or
 *   newer worker controls it.
 * - The cache names and `INITIAL_PWA_STATE` are added: 9.1 names the caches, and the page needs a
 *   state before the first `status`.
 *
 * Contract notes (T11; sw.ts, precache.ts, lib/app/pwa*.ts implement them):
 * - **Navigations are cache-first**, not only offline: a page always opens as the build its worker
 *   cached, and a newer build arrives through the update flow ("New version · Reload"). A navigation
 *   to a path that is not a page of the build passes through.
 * - **The engine `manifest.json` is served from the build's app cache** (cache-first, whatever the
 *   request's cache mode), so a page boots the engine of its own build; the web manifest
 *   (`manifest.webmanifest`) is network-first. `version.json` stays network-only (never cached).
 * - **What the precache checks.** Files without a hash in their name (pages, manifests, icons) and
 *   the engine assets are checked against SHA-256 values baked into sw.js; a mismatch fails the
 *   install, so a cache never holds another build's page. A request for an engine asset with
 *   `?recheck` (`RECHECK_PARAM`, the engine worker's retry after a failed check; was `cache:
 *   'reload'` until T12) goes to the network and replaces the entry once its bytes check out.
 * - **`status` is posted** to every window on activate (the first install claims the open pages)
 *   and answered on request; the page asks once registered and whenever the controller changes.
 *   `offlineReady` and `engine` change only then.
 * - `skip-waiting` goes to `registration.waiting`; `status` to the controller, or to
 *   `registration.active` while the page is not yet controlled.
 *
 * Contract notes (T11 review, 2026-12-01):
 * - **Cache names hold the base path** (`appCacheName(build, base)`, `engineCacheName(base)`): every
 *   project page on one origin (`<user>.github.io/<project>/`) shares one CacheStorage, and a
 *   worker deletes only its own base's caches and entries (review L1). The names had not shipped.
 * - **A page tells its build** with `status` (`build`, ADR-0012's id). The worker keeps a build's
 *   app cache, and the engine entries its manifest names, while a window of that build is open (or
 *   one whose build it does not know yet), so a tab still on an older build keeps its own chunks
 *   after another tab updated (review M1). A page whose controller is of another build is stale:
 *   it offers the reload. The engine worker asks for `manifest.json?build=<its build>`, which the
 *   service worker answers from that build's cache or refuses (503): a tab never boots another
 *   build's engine.
 *
 * Contract notes (T12, adopted by the user on 2026-12-01; phase-4.md 9.3, 9.4):
 * - **In Chromium, ruby.wasm in `engineCacheName(base)` is uncompressed**, as `application/wasm`,
 *   under its published URL (`ruby.<hash12>.wasm.gz`), so the engine worker compiles it with
 *   `WebAssembly.compileStreaming` (the code cache then serves the compile) while a tee of the
 *   bytes is checked against the manifest (src/engine/manifest.ts `loadWasmAsset`): 30.6 MB in
 *   place of 9.1 MB, plus the code cache beside the entry (about 4 MB).
 * - **WebKit keeps the published file** (the user, 2026-12-01, T12 review L1): it has no wasm code
 *   cache, so the larger entry would buy nothing. The service worker tells the two by
 *   precache.ts `hasWasmCodeCache`.
 * - An entry in the other form (T11's published file in Chromium, a T12 build's uncompressed copy
 *   in WebKit) is put in again in this browser's form at the next install, best effort
 *   (precache.ts `convertTo`).
 * - **Over the quota**, the published file is kept instead; the worker gunzips it as before, and
 *   `offlineReady` is still true. A write that fails otherwise fails the install as before (L5).
 * - `engine` (the hashes) and the tidy are unchanged: entries are named by their published URLs.
 */

// The build id ends in the build's UTC time as `yyyymmddhhmm` (scripts/astro-build-id.mjs): the tidy
// compares builds by it and never deletes a newer one. Keep that ending if the id's shape changes.

/**
 * The query parameter of the engine worker's second fetch of an engine asset, after a copy failed its
 * check (src/engine/worker.ts): the service worker takes it from the network and replaces the entry
 * (precache.ts `route`). A marker of its own, not `cache: 'reload'`: Chromium also gives a worker's
 * requests that mode when its cache is off (DevTools, Playwright's request routing), which would
 * send every engine fetch to the network (T12).
 */
export const RECHECK_PARAM = 'recheck';

/** From the page to the service worker (6.6). */
export type ToServiceWorker =
	| { readonly type: 'skip-waiting' }
	/** `build`: the asking page's build id (contract notes, review M1). */
	| { readonly type: 'status'; readonly build?: string };

/** The cached engine assets' hashes (contract notes). */
export interface EngineCacheState {
	readonly ruby: string;
	readonly bundle: string;
	readonly docs: string | null;
}

/** From the service worker to the page (6.6). */
export type FromServiceWorker = {
	readonly type: 'status';
	readonly build: string;
	readonly offlineReady: boolean;
	readonly engine: EngineCacheState | null;
};

/** What the page knows of the PWA (6.6), as `app.pwa` (state/app-storage.ts). */
export interface PwaState {
	/** Both caches are complete: Settings show "Ready to work offline". */
	offlineReady: boolean;
	/** A new service worker waits: "New version · Reload" (ADR-0012 #6). */
	updateWaiting: boolean;
	/** Chromium's `beforeinstallprompt` was kept: "Install app" is offered (9.2). */
	installable: boolean;
	/** Running as an installed app (`display-mode: standalone`, or after `appinstalled`). */
	installed: boolean;
	/** `navigator.storage.persisted()`; null when unknown or not supported (9.4). */
	persisted: boolean | null;
}

/** Before the first `status` and without a service worker. */
export const INITIAL_PWA_STATE: Readonly<PwaState> = Object.freeze({
	offlineReady: false,
	updateWaiting: false,
	installable: false,
	installed: false,
	persisted: null,
});

/** Every app cache starts with this; the base path and the build id follow. */
export const APP_CACHE_PREFIX = 'mainspring-app-';
/** The engine cache's name starts with this; the base path follows. */
export const ENGINE_CACHE_PREFIX = 'mainspring-engine';

/**
 * The app cache of one build (ADR-0012 build id, e.g. `3f2a91bc-202611131402`) under the site's base
 * path (`/` or `/mainspring/`): `mainspring-app-/mainspring/3f2a91bc-202611131402`.
 */
export function appCacheName(build: string, base: string): string {
	return APP_CACHE_PREFIX + base + build;
}

/** The engine assets of every build under one base path, by content-hashed name. */
export function engineCacheName(base: string): string {
	return ENGINE_CACHE_PREFIX + base;
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function isToServiceWorker(v: unknown): v is ToServiceWorker {
	if (!isRecord(v)) return false;
	if (v['type'] === 'skip-waiting') return true;
	return v['type'] === 'status' && (v['build'] === undefined || typeof v['build'] === 'string');
}

function isEngineCacheState(v: unknown): v is EngineCacheState {
	return (
		isRecord(v) &&
		typeof v['ruby'] === 'string' &&
		typeof v['bundle'] === 'string' &&
		(v['docs'] === null || typeof v['docs'] === 'string')
	);
}

export function isFromServiceWorker(v: unknown): v is FromServiceWorker {
	return (
		isRecord(v) &&
		v['type'] === 'status' &&
		typeof v['build'] === 'string' &&
		typeof v['offlineReady'] === 'boolean' &&
		(v['engine'] === null || isEngineCacheState(v['engine']))
	);
}
