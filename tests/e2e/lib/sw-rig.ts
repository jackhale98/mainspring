// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the service worker specs share (phase-4.md 13.2, 13.4, 16.2): offline.spec.ts,
 * pwa-update.spec.ts and tests/base-path/offline.spec.ts.
 *
 * - **Service workers allowed.** The default projects block them (playwright.config.ts), so routing
 *   and caching never reach another spec. These fixtures allow them.
 * - **A site of their own.** Each Playwright worker serves the built `dist/` itself, as GitHub Pages
 *   does (scripts/serve-pages.mjs), under the base the build was made with (read from the built
 *   page; `/mainspring/` in the base-path run). The server records every request, so a spec can
 *   show that nothing reached it while offline, and it can answer a path with other bytes
 *   (`override`), which makes a second build: a `sw.js` with another build id. Overrides end with
 *   the test.
 * - **Timings** (`withTimings`, `timings`): an init script marks, in page time, when the app shell
 *   is on screen (the status strip's engine pill exists), when the engine is ready and when the
 *   first result is in ("Scheduled"), plus the browser's first contentful paint where it has one.
 * - **As Pages, or with the build's headers** (`startSite(dir, { headers: true })`, phase-4 T19): by
 *   default the site is served as GitHub Pages serves it, so the pages carry their policy in a
 *   `<meta>` tag only; with `headers` every response, an override's too, gets the headers the build's
 *   `_headers` file gives its path, as Cloudflare sends them (csp.spec.ts).
 * - The network guard (fixtures.ts) runs as in every Phase 4 spec. WebKit in Playwright does not
 *   route a request that a service worker passes on to the network, so on the iPhone project the
 *   guard sees only what the page asks before a service worker controls it (the app asks no other
 *   host either way).
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { headersFor, parseHeaders } from '../../../scripts/headers-file.mjs';
import { createPagesServer } from '../../../scripts/serve-pages.mjs';
import { ENGINE_ROLES } from '../../../scripts/astro-sw.mjs';
import { engineCacheName } from '../../../src/pwa/messages';
import { test as base } from './fixtures';
import { READY_TIMEOUT_MS } from './text-mode';

export const DIST = path.join(process.cwd(), 'dist');
/** The engine manifest's role of the interpreter (scripts/astro-sw.mjs). */
const [INTERP] = ENGINE_ROLES;

/** The base path the build in `dist/` was made with, from its app page's manifest link. */
export function builtBase(dir = DIST): string {
	const html = readFileSync(path.join(dir, 'app', 'index.html'), 'utf8');
	const m = /href="([^"]*)manifest\.webmanifest"/.exec(html);
	if (!m?.[1]) throw new Error('dist/app/index.html links no manifest: build the site first');
	return m[1];
}

export interface Site {
	/** The site's URL, base included, with a trailing slash. */
	readonly url: string;
	readonly origin: string;
	readonly base: string;
	/** Every request path (with its query) the server saw, in order. */
	readonly hits: string[];
	/**
	 * Answers `path` (under the base, e.g. `sw.js`) with `body` until the test ends; `cache` is its
	 * Cache-Control (`no-store` keeps a file out of the HTTP cache, so only the service worker has it).
	 */
	override(rel: string, body: string | Buffer, type?: string, cache?: string): void;
	clear(): void;
	close(): Promise<void>;
}

export interface SiteOptions {
	/** Every response gets the headers the build's `_headers` gives its path (module comment). */
	readonly headers?: boolean;
	/** Sent with every response besides, e.g. a `Content-Security-Policy-Report-Only` probe. */
	readonly extra?: Readonly<Record<string, string>>;
}

/** Serves the build in `dir` on a port of its own (module comment); `close` it after. */
export async function startSite(dir = DIST, opts: SiteOptions = {}): Promise<Site> {
	const sitebase = builtBase(dir);
	const headers = opts.headers ?? false;
	const pages = createPagesServer({ dir, base: sitebase, headers });
	const serve = pages.listeners('request')[0] as (q: IncomingMessage, s: ServerResponse) => void;
	const rules = headers ? parseHeaders(readFileSync(path.join(dir, '_headers'), 'utf8')) : [];
	const overrides = new Map<string, { body: string | Buffer; type: string; cache: string }>();
	const hits: string[] = [];
	const server: Server = createServer((req, res) => {
		const url = req.url ?? '/';
		hits.push(url);
		for (const [name, value] of Object.entries(opts.extra ?? {})) res.setHeader(name, value);
		const pathname = new URL(url, 'http://site.invalid').pathname;
		const o = overrides.get(pathname);
		if (o && req.method === 'GET') {
			const own = Object.fromEntries(
				[...headersFor(rules, pathname).values()].map((h) => [h.name, h.value]),
			);
			res.writeHead(200, { ...own, 'Content-Type': o.type, 'Cache-Control': o.cache });
			res.end(o.body);
			return;
		}
		serve(req, res);
	});
	await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
	const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
	return {
		url: origin + sitebase,
		origin,
		base: sitebase,
		hits,
		override: (rel, body, type = 'application/javascript; charset=utf-8', cache = 'max-age=600') =>
			void overrides.set(sitebase + rel, { body, type, cache }),
		clear: () => overrides.clear(),
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}

export const test = base.extend<{ siteReset: void }, { site: Site }>({
	site: [
		async ({}, use) => {
			const site = await startSite();
			await use(site);
			await site.close();
		},
		{ scope: 'worker' },
	],
	baseURL: async ({ site }, use) => use(site.url),
	serviceWorkers: async ({}, use) => use('allow'),
	siteReset: [
		async ({ site }, use) => {
			site.clear();
			await use();
			site.clear();
		},
		{ auto: true },
	],
});
export { expect };

/** What the init script of `withTimings` marks, in ms of page time. */
export interface Timings {
	/** The browser's first contentful paint, where it reports one. */
	fcp: number | null;
	/** The app shell is on screen: the status strip's engine pill exists. */
	shell: number | null;
	engineReady: number | null;
	firstResult: number | null;
}

/** Marks the moments of `Timings` in every page of the context. Before the pages open. */
export async function withTimings(context: BrowserContext): Promise<void> {
	await context.addInitScript(() => {
		const t = { fcp: null, shell: null, engineReady: null, firstResult: null } as Record<
			string,
			number | null
		>;
		(window as unknown as { __timings: typeof t }).__timings = t;
		try {
			new PerformanceObserver((list) => {
				for (const e of list.getEntries()) {
					if (e.name === 'first-contentful-paint') t['fcp'] ??= Math.round(e.startTime);
				}
			}).observe({ type: 'paint', buffered: true });
		} catch {
			// No paint timing here: fcp stays null.
		}
		const look = (): boolean => {
			const now = Math.round(performance.now());
			const pill = document.querySelector('[data-testid="engine-status"]');
			if (pill) t['shell'] ??= now;
			if (pill?.textContent?.trim() === 'Engine: Ready') t['engineReady'] ??= now;
			const strip = document.querySelector('[role="group"][aria-label="Plan status"]');
			if (strip?.textContent?.includes('Scheduled')) t['firstResult'] ??= now;
			return t['shell'] !== null && t['engineReady'] !== null && t['firstResult'] !== null;
		};
		const watch = new MutationObserver(() => {
			if (look()) watch.disconnect();
		});
		watch.observe(document, { subtree: true, childList: true, characterData: true });
	});
}

/** The page's `Timings` once all three app marks are in. */
export async function timings(page: Page): Promise<Timings> {
	await expect
		.poll(() =>
			page.evaluate(() => {
				const t = (window as unknown as { __timings?: Timings }).__timings;
				return t?.shell != null && t.engineReady != null && t.firstResult != null;
			}),
		)
		.toBe(true);
	return page.evaluate(() => (window as unknown as { __timings: Timings }).__timings);
}

/** Opens the popover that lists this app's build (desktop: the engine pill; phones: the status). */
export async function openAppDetails(page: Page): Promise<void> {
	const desktop = page.getByTestId('engine-info');
	await ((await desktop.isVisible()) ? desktop : page.getByTestId('status-button')).click();
	await expect(page.getByTestId('engine-info-details')).toBeVisible();
}

export async function closeAppDetails(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('engine-info-details')).toBeHidden();
}

/**
 * Opens Settings (T17) from the app's details: the popover's "Settings…" on every layout (the sheet
 * is the shared bottom Sheet everywhere). The popover closes as the sheet opens.
 */
export async function openSettings(page: Page): Promise<void> {
	await openAppDetails(page);
	await page.getByTestId('app-settings').click();
	await expect(page.getByTestId('settings-sheet')).toBeVisible();
	await expect(page.getByTestId('engine-info-details')).toBeHidden();
}

/** Closes Settings with Escape and waits until it has gone. */
export async function closeSettings(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('settings-sheet')).toBeHidden();
}

/**
 * Waits until Settings says "Ready to work offline", and that the page is controlled. With `shot`,
 * a screenshot of the open Settings sheet is saved there first.
 */
export async function readyOffline(page: Page, shot?: string): Promise<void> {
	await openSettings(page);
	await expect(page.getByTestId('settings-offline')).toHaveText('Ready to work offline', {
		timeout: READY_TIMEOUT_MS,
	});
	if (shot) await page.screenshot({ path: shot });
	await closeSettings(page);
	await expect
		.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
		.toBe(true);
}

/** The build id of the service worker that controls the page (its `status`, messages.ts). */
export function controllerBuild(page: Page): Promise<string | null> {
	return page.evaluate(
		() =>
			new Promise<string | null>((resolve) => {
				const c = navigator.serviceWorker.controller;
				if (!c) return resolve(null);
				navigator.serviceWorker.addEventListener('message', function on(e: MessageEvent) {
					const d = e.data as { type?: string; build?: string };
					if (d?.type !== 'status') return;
					navigator.serviceWorker.removeEventListener('message', on);
					resolve(d.build ?? null);
				});
				c.postMessage({ type: 'status' });
			}),
	);
}

/** The cache names on the page's origin. */
export const cacheNames = (page: Page): Promise<string[]> => page.evaluate(() => caches.keys());

/** The URLs in the engine cache of the site's base (messages.ts `engineCacheName`), sorted. */
export const engineEntries = (page: Page, base: string): Promise<string[]> =>
	page.evaluate(
		async (name) => (await (await caches.open(name)).keys()).map((r) => r.url).sort(),
		engineCacheName(base),
	);

/**
 * Whether the service worker keeps ruby.wasm uncompressed in this browser: Chromium, which has a
 * wasm code cache (src/pwa/precache.ts `hasWasmCodeCache`; the user, 2026-12-01). WebKit keeps the
 * published file and its worker gunzips it, so it never boots streamed from the cache.
 */
export const keepsUncompressed = (page: Page): boolean =>
	page.context().browser()?.browserType().name() === 'chromium';

/** The engine cache entry this browser keeps of the published ruby.wasm `interp` (9.3). */
export function keptEntry(
	interp: { bytes: number; rawBytes: number },
	uncompressed: boolean,
): { bytes: number; type: string } {
	return uncompressed
		? { bytes: interp.rawBytes, type: 'application/wasm' }
		: { bytes: interp.bytes, type: 'application/gzip' };
}

/** The published ruby.wasm of the build in `dir`: its URL path under `base` and both its sizes. */
export function publishedInterpreter(
	base: string,
	dir = DIST,
): { url: string; bytes: number; rawBytes: number } {
	const m = JSON.parse(readFileSync(path.join(dir, 'engine', 'manifest.json'), 'utf8')) as Record<
		string,
		{ path: string; bytes: number; rawBytes: number }
	>;
	const e = m[INTERP]!;
	return { url: `${base}engine/${e.path}`, bytes: e.bytes, rawBytes: e.rawBytes };
}

/** What the engine cache of `base` holds under `url`: its size and content type, or null. */
export const engineCacheEntry = (page: Page, base: string, url: string) =>
	page.evaluate(
		async ([name, u]) => {
			const r = await (await caches.open(name)).match(u);
			return r
				? { bytes: (await r.arrayBuffer()).byteLength, type: r.headers.get('content-type') }
				: null;
		},
		[engineCacheName(base), url] as const,
	);

/** The engine worker's boot timings, as it logs them (`[engine] boot`; runtime.ts `BootTimings`). */
export interface EngineBoot {
	totalMs: number;
	/** ruby.wasm was compiled as it streamed, from the engine cache's `application/wasm` entry. */
	streamed: boolean;
	/** The epoch ms the boot ended (worker.ts). */
	endedAt: number;
	[k: string]: unknown;
}

/** Collects the boot timings of every engine worker `page` starts, from now on. */
export function engineBoots(page: Page): EngineBoot[] {
	const boots: EngineBoot[] = [];
	page.on('worker', (w) =>
		w.on('console', (m) => {
			const t = m.text();
			if (t.startsWith('[engine] boot ')) boots.push(JSON.parse(t.slice(14)) as EngineBoot);
		}),
	);
	return boots;
}

/**
 * A `sw.js` whose engine-cache writes of ruby.wasm fail as over the quota (`QuotaExceededError`):
 * `uncompressed` only the uncompressed `application/wasm` form (phase-4.md 9.4: the published file
 * is kept instead), `every` any form (the first install fails: L5). The build's own sw.js follows.
 */
export function quotaServiceWorker(fail: 'uncompressed' | 'every', dir = DIST): string {
	const { url } = publishedInterpreter(builtBase(dir), dir);
	const shim = `(() => {
	const put = Cache.prototype.put;
	Cache.prototype.put = function (req, res) {
		const url = new URL(typeof req === 'string' ? req : req.url, self.location.href).pathname;
		const wasm = (res && res.headers.get('content-type')) === 'application/wasm';
		if (url === ${JSON.stringify(url)} && (${fail === 'every'} || wasm))
			return Promise.reject(new DOMException('over the quota (test)', 'QuotaExceededError'));
		return put.call(this, req, res);
	};
})();
`;
	return shim + readFileSync(path.join(dir, 'sw.js'), 'utf8');
}
