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
 * The queued GitHub commit of 16.2 step 5 needs the sync controller (T7) and is added with it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { precacheList } from '../../../scripts/astro-sw.mjs';
import { engineCacheName } from '../../../src/pwa/messages';
import { modKey } from './keys';
import { DIST, readyOffline, timings, withTimings, type Site, type Timings } from './sw-rig';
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
	});

	const before = site.hits.length;
	let fromCache: Timings | null = null;
	await test.step('offline, a new page at the start URL opens from the cache', async () => {
		await context.setOffline(true);
		await page.close();
		page = await context.newPage();
		await page.goto('app/');
		await scheduled(page);
		fromCache = await timings(page);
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
		const wasm = await page.evaluate(async (name) => {
			const c = await caches.open(name);
			const key = (await c.keys()).find((r) => /\/[a-z]+\.[0-9a-f]{12}\.wasm\.gz$/.test(r.url));
			if (!key) return null;
			// The gzip magic and nothing after it: the worker's check fails.
			await c.put(key, new Response(new Uint8Array([0x1f, 0x8b, 8, 0])));
			return new URL(key.url).pathname;
		}, engineCacheName(site.base));
		expect(wasm).not.toBeNull();
		const at = site.hits.length;
		await page.reload();
		await scheduled(page);
		expect(site.hits.slice(at)).toContain(wasm);
		const size = (p: string) => fs.statSync(path.join(DIST, p.slice(site.base.length))).size;
		await expect
			.poll(() =>
				page.evaluate(
					async ([u, name]) => {
						const r = await (await caches.open(name)).match(u);
						return r ? (await r.arrayBuffer()).byteLength : 0;
					},
					[wasm!, engineCacheName(site.base)] as const,
				),
			)
			.toBe(size(wasm!));
	});

	const id = JSON.parse(fs.readFileSync(path.join(DIST, 'version.json'), 'utf8')) as { id: string };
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
