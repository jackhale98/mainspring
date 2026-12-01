// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The gate's offline criterion (phase-4.md 16.2), shared by tests/e2e/offline.spec.ts (desktop,
 * Pixel 7, iPhone 14) and tests/base-path/offline.spec.ts (under /mainspring/):
 *
 * 1. One online visit to the app, until the popover says "Ready to work offline"; an edit stores
 *    the plan in the browser (a sample's first change stores a copy).
 * 2. `context.setOffline(true)`, the page closed, a new page opened at the start URL (`app/`).
 * 3. The app opens from the cache, the engine boots from the cache, and the last plan shows and
 *    schedules ("Scheduled"). The timings from the cache are recorded.
 * 4. An edit reschedules (the finish moves); a reload, still offline, keeps it. A deep link
 *    (`app?sample=…`) opens offline too, and nothing reached the server while offline.
 * 5. Back online, a damaged engine file in the cache fails the worker's check and is fetched again.
 *
 * `offlineCommitScenario` is 16.2's step 5, a test of its own: a plan opened from the fake GitHub,
 * a commit made offline is queued by the sync controller (T7, through its e2e hook `?hooks=sync`;
 * the Commit sheet is T14's), and back online it is pushed. The fake GitHub answers routed requests
 * even under `setOffline(true)` in Chromium, so "offline" is the browser's (`navigator.onLine`), as
 * the controller reads it; and nothing reaches the fake while offline.
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import type { GitHubLocation } from '../../../src/lib/storage/types';
import type { SyncHook } from '../../../src/lib/sync/sync-hook';
import type { FakeGitHub } from '../../fakes/github/fake-github';
import { precacheList } from '../../../scripts/astro-sw.mjs';
import { appCacheName, engineCacheName, RECHECK_PARAM } from '../../../src/pwa/messages';
import { modKey } from './keys';
import {
	DIST,
	engineBoots,
	engineCacheEntry,
	keepsUncompressed,
	keptEntry,
	publishedInterpreter,
	readyOffline,
	timings,
	withTimings,
	type Site,
	type Timings,
} from './sw-rig';
import { editor, READY_TIMEOUT_MS, strip } from './text-mode';

const OUT = path.join(process.cwd(), 'test-results', 'offline.json');
const SHOTS = path.join(process.cwd(), 'docs', 'phases', 'screenshots', 'phase-4');
const SHOT_NAMES: Record<string, string> = {
	desktop: 'desktop',
	'pixel-7': 'pixel7',
	'iphone-14': 'iphone14',
};
const SAMPLE = 'ui-basic';

/** Adds `text` at the end of the open file. */
async function typeAtEnd(page: Page, text: string): Promise<void> {
	// A phone opens the plan on the tab it shows first: the editor is the Text tab.
	const tab = page.getByRole('tab', { name: 'Text', exact: true });
	if (await tab.isVisible()) await tab.click();
	await editor(page).click();
	await page.keyboard.press(`${await modKey(page)}+End`);
	await page.keyboard.insertText(text);
}

const finishAttr = (page: Page) => strip(page).locator('time');

async function scheduled(page: Page): Promise<void> {
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

/** A task that moves the plan's finish to `day` of June 2026. */
const taskEnding = (id: string, start: string): string =>
	`\ntask ${id} "${id}" {\n  start ${start}\n  duration 3d\n}\n`;

function record(key: string, value: unknown): void {
	fs.mkdirSync(path.dirname(OUT), { recursive: true });
	const old = fs.existsSync(OUT) ? (JSON.parse(fs.readFileSync(OUT, 'utf8')) as object) : {};
	fs.writeFileSync(OUT, `${JSON.stringify({ ...old, [key]: value }, null, 2)}\n`);
}

export async function offlineScenario(
	o: { context: BrowserContext; page: Page; site: Site },
	info: TestInfo,
): Promise<Page> {
	const { context, site } = o;
	let page = o.page;
	const interp = publishedInterpreter(site.base);
	const uncompressed = keepsUncompressed(page);
	// The gate's pictures (16.2), light, from the run at the root base only.
	const device = site.base === '/' ? SHOT_NAMES[info.project.name] : undefined;
	const shot = (name: string) =>
		device ? path.join(SHOTS, `offline-${name}-${device}.png`) : undefined;
	await withTimings(context);
	let online: Timings | null = null;

	await test.step('one online visit, until ready to work offline', async () => {
		await page.goto(`app?sample=${SAMPLE}&mode=text`);
		await scheduled(page);
		online = await timings(page);
		await typeAtEnd(page, taskEnding('online_one', '2026-06-01'));
		await expect(finishAttr(page)).toHaveAttribute('datetime', /^2026-06-0[34]/, {
			timeout: READY_TIMEOUT_MS,
		});
		// The copy is stored: the address drops the sample (App.svelte), so `app/` opens it.
		await expect(page).not.toHaveURL(/[?&]sample=/, { timeout: 10_000 });
		await readyOffline(page, shot('ready'));
		// The site serves the engine as Pages does (application/gzip): this first visit gunzipped it.
		// Chromium's service worker keeps it uncompressed for the next, which the code cache then
		// serves; WebKit's keeps the published file (phase-4.md 9.3, 9.4).
		expect(await engineCacheEntry(page, site.base, interp.url)).toEqual(
			keptEntry(interp, uncompressed),
		);
	});

	const before = site.hits.length;
	let fromCache: Timings | null = null;
	await test.step('offline, a new page at the start URL opens from the cache', async () => {
		await context.setOffline(true);
		await page.close();
		page = await context.newPage();
		const boots = engineBoots(page);
		await page.goto('app/');
		await scheduled(page);
		fromCache = await timings(page);
		// Chromium compiled ruby.wasm as it streamed from the cache (from its code cache); WebKit
		// gunzipped the published file. Every boot did; a watchdog restart on a loaded runner may add
		// one (T12 review L2).
		await expect.poll(() => boots.length).toBeGreaterThan(0);
		expect(boots.every((b) => b.streamed === uncompressed)).toBe(true);
		const opened = shot('open');
		if (opened) await page.screenshot({ path: opened });
		await expect(finishAttr(page)).toHaveAttribute('datetime', /^2026-06-0[34]/);
	});

	let reloaded: Timings | null = null;
	await test.step('an edit reschedules; a reload, still offline, keeps it', async () => {
		await typeAtEnd(page, taskEnding('offline_two', '2026-06-15'));
		await expect(finishAttr(page)).toHaveAttribute('datetime', /^2026-06-1[78]/, {
			timeout: READY_TIMEOUT_MS,
		});
		await expect(strip(page)).toContainText('Scheduled');
		await page.reload();
		await scheduled(page);
		reloaded = await timings(page);
		await expect(finishAttr(page)).toHaveAttribute('datetime', /^2026-06-1[78]/);
	});

	await test.step('a deep link opens offline too, and nothing reached the server', async () => {
		await page.goto('app?sample=upstream-tutorial&mode=visual');
		await scheduled(page);
		await expect(finishAttr(page)).toHaveAttribute('datetime', /^2002-/);
		// The browser's own update check of the service worker script runs outside Playwright's
		// offline emulation in Chromium (the app never asks for sw.js); everything else came from the
		// service worker's caches.
		const asked = site.hits.slice(before).filter((h) => h !== `${site.base}sw.js`);
		expect(asked, 'requests while offline').toEqual([]);
	});

	await test.step('back online, a damaged engine file is fetched again', async () => {
		await context.setOffline(false);
		// Two damages: gzip that does not unpack (the bytes path), and wasm of the wrong size served as
		// application/wasm (the streamed compile, whose tee fails the check before anything runs).
		for (const damage of ['gzip', 'wasm'] as const) {
			await page.evaluate(
				async ([name, key, kind]) =>
					(await caches.open(name)).put(
						key,
						kind === 'gzip'
							? new Response(new Uint8Array([0x1f, 0x8b, 8, 0]))
							: new Response(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), {
									headers: { 'Content-Type': 'application/wasm' },
								}),
					),
				[engineCacheName(site.base), interp.url, damage] as const,
			);
			const at = site.hits.length;
			await page.reload();
			await scheduled(page);
			// The worker's check failed, and its second fetch went to the network (`?recheck`).
			expect(site.hits.slice(at), damage).toContain(`${interp.url}?${RECHECK_PARAM}=1`);
			// Checked and kept again in this browser's form (9.3).
			await expect
				.poll(() => engineCacheEntry(page, site.base, interp.url))
				.toEqual(keptEntry(interp, uncompressed));
		}
	});

	const id = JSON.parse(fs.readFileSync(path.join(DIST, 'version.json'), 'utf8')) as { id: string };

	await test.step('a page lost from the cache is cached again (re-review B1)', async () => {
		const name = appCacheName(id.id, site.base);
		const key = `${site.base}app/`;
		const has = () =>
			page.evaluate(async ([n, k]) => !!(await (await caches.open(n)).match(k)), [
				name,
				key,
			] as const);
		expect(
			await page.evaluate(async ([n, k]) => (await caches.open(n)).delete(k), [name, key] as const),
		).toBe(true);
		await page.reload();
		await scheduled(page);
		// The page's status finds the build's cache incomplete; the worker fills it again.
		await expect.poll(has, { timeout: READY_TIMEOUT_MS }).toBe(true);
		await readyOffline(page);
	});
	const { precache } = precacheList(DIST, site.base, id.id);
	record(`${info.project.name}${site.base === '/' ? '' : ` ${site.base}`}`, {
		base: site.base,
		precache: {
			files: precache.hashed.length + precache.checked.length + precache.engine.length,
			appBytes: precache.bytes.app,
			engineBytes: precache.bytes.engine,
		},
		note: 'ms of page time from navigation: firstVisit over the network (cold), offline from the service worker cache',
		firstVisit: online,
		offline: fromCache,
		offlineReload: reloaded,
	});
	return page;
}

const TOKEN = 'SECRET-e2e-offline-commit-5c1e';
const REPO = 'octo/plans';
const PLAN_DIR = 'plans/offline';
const PLAN = 'project p "P" 2027-01-04 +1m\ntask t "T" {\n  duration 1d\n}\n';

/** Calls the sync hook's method `name` in `page` (plain data both ways). */
function hook<K extends keyof SyncHook>(
	page: Page,
	name: K,
	...args: SyncHook[K] extends (...a: infer A) => unknown ? A : never
): Promise<SyncHook[K] extends (...a: never[]) => infer R ? Awaited<R> : never> {
	return page.evaluate(
		([n, a]) => {
			const h = (
				window as unknown as { __mainspringSync: Record<string, (...x: unknown[]) => unknown> }
			).__mainspringSync;
			return h[n]!(...a);
		},
		[name, args] as const,
	) as never;
}

const syncKind = (page: Page) => hook(page, 'status').then((s) => s?.kind ?? null);

/** 16.2 step 5 (module comment). */
export async function offlineCommitScenario(o: {
	context: BrowserContext;
	page: Page;
	site: Site;
	github: FakeGitHub;
}): Promise<void> {
	const { context, site, github } = o;
	let page = o.page;
	github.addToken(TOKEN, { login: 'octo' });
	github.seedRepo({ owner: 'octo', name: 'plans', files: { [`${PLAN_DIR}/plan.tjp`]: PLAN } });
	const before = github.head(REPO);

	await test.step('online: the plan opens from GitHub, and the app gets ready to work offline', async () => {
		await page.goto('app?hooks=sync');
		await page.waitForFunction(() => '__mainspringSync' in window);
		const account = await hook(page, 'signInWithToken', TOKEN);
		expect(account).not.toBeNull();
		const loc: GitHubLocation = {
			kind: 'github',
			account: account!,
			owner: 'octo',
			repo: 'plans',
			branch: 'main',
			dir: PLAN_DIR,
		};
		expect(await hook(page, 'openGitHub', loc)).toBe(true);
		await expect.poll(() => syncKind(page), { timeout: READY_TIMEOUT_MS }).toBe('saved');
		await scheduled(page);
		await readyOffline(page);
	});

	await test.step('offline, a new page opens the plan from the cache; a commit is queued', async () => {
		await context.setOffline(true);
		await page.close();
		page = await context.newPage();
		await page.goto('app/?hooks=sync');
		await scheduled(page);
		await page.waitForFunction(() => '__mainspringSync' in window);
		await expect.poll(() => hook(page, 'ready'), { timeout: READY_TIMEOUT_MS }).toBe(true);
		expect(await hook(page, 'replaceText', 'plan.tjp', 'duration 1d', 'duration 3d')).toBe(true);
		await expect.poll(() => syncKind(page)).toBe('changes');
		expect(await hook(page, 'save')).toMatchObject({ kind: 'queued', why: 'offline' });
		expect(await hook(page, 'status')).toMatchObject({ kind: 'queued', why: 'offline', writes: 1 });
		expect(github.head(REPO)).toBe(before);
	});

	await test.step('back online, the queued commit is pushed', async () => {
		await context.setOffline(false);
		await expect.poll(() => syncKind(page), { timeout: READY_TIMEOUT_MS }).toBe('saved');
		expect(github.head(REPO)).not.toBe(before);
		expect(github.text(REPO, `${PLAN_DIR}/plan.tjp`)).toContain('duration 3d');
		// The app's own files still come from the service worker's caches.
		expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
		expect(site.base.endsWith('/')).toBe(true);
	});
}
