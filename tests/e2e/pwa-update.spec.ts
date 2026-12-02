// SPDX-License-Identifier: GPL-2.0-or-later
// The service worker's update (phase-4.md 9.1, 13.2; ADR-0012 #6 and its amendment), on desktop,
// Pixel 7 and iPhone 14, with service workers allowed (lib/sw-rig.ts). A second build is the same
// site with another build id in sw.js and version.json (`override`): its worker installs beside the
// first and waits; "Check for updates" finds it (the version check also asks the browser for the new
// worker); "New version · Reload" sends skip-waiting, and the page reloads onto the new worker, which
// has deleted the old build's app cache and kept the engine it shares.
//
// Reload asks first only while a save is in flight (or work would be lost, or the conflict view is
// open). Where the browser has a folder picker, a Save to… a folder is held in flight: Reload asks,
// "Cancel" keeps the page, and once the save is done Reload goes ahead without asking. The iPhone has
// no folder to save to (and GitHub commits come with T7), so there it shows that nothing asks.
//
// ruby.wasm in the engine cache in the other form than this browser keeps (phase-4.md 9.3, 9.4):
// the published file that T11 kept, in Chromium, or the uncompressed copy a T12 build kept, in
// WebKit. The next build's install puts it in again in this browser's form, and the reloaded page
// boots from it (streamed in Chromium, gunzipped in WebKit).
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { strings } from '../../src/lib/strings';
import { hasFolderApi, withPicker } from './lib/folder-rig';
import { appCacheName } from '../../src/pwa/messages';
import {
	cacheNames,
	controllerBuild,
	DIST,
	engineBoots,
	engineCacheEntry,
	engineEntries,
	expect,
	keepsUncompressed,
	keptEntry,
	publishedInterpreter,
	openSettings,
	readyOffline,
	test,
} from './lib/sw-rig';
import { engineCacheName } from '../../src/pwa/messages';
import { READY_TIMEOUT_MS, strip } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 3);

const NEXT = 'ffffffff-209912312359';
/** A build no window runs (its cache made by hand). */
const OLDER = '00000000-202001010000';
const own = (JSON.parse(fs.readFileSync(path.join(DIST, 'version.json'), 'utf8')) as { id: string })
	.id;

async function scheduled(page: Page): Promise<void> {
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

/** Holds every file write of the page (a folder save) until `release`, once `hold` was called. */
async function withHeldWrites(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const W = (globalThis as { FileSystemWritableFileStream?: { prototype: object } })
			.FileSystemWritableFileStream;
		if (!W) return;
		const proto = W.prototype as { close: (...a: unknown[]) => Promise<void> };
		const close = proto.close;
		const w = window as unknown as { held?: Promise<void>; writing?: number };
		proto.close = async function (this: unknown, ...a: unknown[]) {
			w.writing = (w.writing ?? 0) + 1;
			await w.held;
			return close.apply(this, a);
		};
	});
}

/** The "New version · Reload" offer as it shows without opening anything. */
function offered(page: Page, phone: boolean) {
	return page.getByRole('button', {
		name: phone ? /A new version is available\./ : /new version of Mainspring is available/,
	});
}

/** "Check for updates" in the popover that lists this app's build; leaves the popover open. */
async function checkForUpdates(page: Page, phone: boolean): Promise<void> {
	await page.getByTestId(phone ? 'status-button' : 'engine-info').click();
	await page
		.getByTestId('engine-info-details')
		.getByRole('button', { name: strings.update.check })
		.click();
}

/** The second build's sw.js: another build id, and without `drop` in its precache list. */
function nextServiceWorker(drop?: string): string {
	const sw = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
	expect(sw).toContain(own);
	const next = sw.replaceAll(own, NEXT);
	if (drop === undefined) return next;
	// The minifier writes the list as strings or as one comma-joined string.
	const without = [`"${drop}",`, `\`${drop}\`,`, `${drop},`].reduce(
		(t, f) => t.replace(f, ''),
		next,
	);
	expect(without.length, `${drop} is in the precache list`).toBeLessThan(next.length);
	return without;
}

const waitingState = (page: Page) =>
	page.evaluate(
		async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state ?? null,
	);

/** The "New version · Reload" control: the strip's button, or on a phone the status popover's. */
async function newVersionReload(page: Page, phone: boolean) {
	if (!phone) return page.getByRole('button', { name: /new version of Mainspring is available/ });
	const details = page.getByTestId('engine-info-details');
	if (!(await details.isVisible())) await page.getByTestId('status-button').click();
	return page.getByRole('button', { name: 'New version · Reload' });
}

test('a second build’s worker waits; Reload activates it, asking first only while a save runs', async ({
	page,
	site,
}, info) => {
	const phone = info.project.name !== 'desktop';
	const dialogs: string[] = [];
	page.on('dialog', (d) => {
		dialogs.push(d.message());
		void d.dismiss();
	});
	await withPicker(page);
	await withHeldWrites(page);
	await page.goto('app?sample=ui-basic&mode=visual&hooks=files');
	await scheduled(page);
	await readyOffline(page);
	expect(await controllerBuild(page)).toBe(own);
	const engine = await engineEntries(page, site.base);
	expect(engine).toHaveLength(3);
	// An older build no window runs any more, and another base's cache on the same origin.
	const abandoned = appCacheName(OLDER, site.base);
	const elsewhere = appCacheName(OLDER, site.base === '/' ? '/elsewhere/' : '/');
	await page.evaluate(
		async (names) => {
			for (const n of names) await (await caches.open(n)).put('/x', new Response('x'));
		},
		[abandoned, elsewhere],
	);
	// The landing page runs no app code and never says a build: it must not hold the tidy back
	// (re-review L1).
	const landing = await page.context().newPage();
	await landing.goto('./');

	await test.step('the second build’s worker installs and waits', async () => {
		const sw = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
		expect(sw).toContain(own);
		site.override('sw.js', sw.replaceAll(own, NEXT));
		site.override('version.json', JSON.stringify({ id: NEXT, builtAt: '2099-12-31T23:59:00Z' }));
		// "Check for updates": the version check finds the newer build and asks for its worker.
		await page.getByTestId(phone ? 'status-button' : 'engine-info').click();
		await page
			.getByTestId('engine-info-details')
			.getByRole('button', { name: strings.update.check })
			.click();
		await expect
			.poll(
				() =>
					page.evaluate(async () => {
						const r = await navigator.serviceWorker.getRegistration();
						return r?.waiting?.state ?? null;
					}),
				{ timeout: READY_TIMEOUT_MS },
			)
			.toBe('installed');
		if (!phone) await page.keyboard.press('Escape');
		await expect(await newVersionReload(page, phone)).toBeVisible();
		expect(await controllerBuild(page)).toBe(own);
	});

	if (await hasFolderApi(page)) {
		await test.step('while a Save to… a folder runs, Reload asks first; Cancel keeps the page', async () => {
			await page.evaluate(() => {
				const w = window as unknown as Record<string, unknown>;
				w['held'] = new Promise<void>((r) => (w['release'] = r));
				const hook = w['__mainspringFiles'] as { saveToFolder(): Promise<unknown> };
				void hook.saveToFolder().then((o) => (w['saved'] = o));
			});
			await expect
				.poll(() => page.evaluate(() => (window as { writing?: number }).writing ?? 0))
				.toBeGreaterThan(0);
			await (await newVersionReload(page, phone)).click();
			await expect.poll(() => dialogs.length).toBe(1);
			expect(dialogs[0]).toBe(strings.update.confirmSaving);
			// Cancelled: the same page, still on the first build's worker.
			expect(await controllerBuild(page)).toBe(own);
			await page.evaluate(() => (window as unknown as { release: () => void }).release());
			await expect
				.poll(() => page.evaluate(() => (window as { saved?: { kind: string } }).saved?.kind))
				.toBe('synced');
		});
	}

	await test.step('with nothing in flight, Reload activates the new worker without asking', async () => {
		const asked = dialogs.length;
		const loaded = page.waitForEvent('load');
		await (await newVersionReload(page, phone)).click();
		await loaded;
		await scheduled(page);
		expect(dialogs).toHaveLength(asked);
		expect(await controllerBuild(page)).toBe(NEXT);
		// The tidy (review M1, L1): a build no window runs goes once the page has said its build;
		// another base's cache stays. The second build here is its sw.js only, so the reloaded page
		// still runs the first build's code and says so: that build's cache stays too.
		await expect.poll(() => cacheNames(page)).not.toContain(abandoned);
		const names = await cacheNames(page);
		expect(names).toContain(appCacheName(NEXT, site.base));
		expect(names).toContain(appCacheName(own, site.base));
		expect(names).toContain(elsewhere);
		// The engine the two builds share stays cached: nothing was fetched again.
		expect(await engineEntries(page, site.base)).toEqual(engine);
		await expect
			.poll(() =>
				page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
			)
			.toBe(false);
	});
});

test('Settings: Check for updates finds the second build, and its Reload activates the new worker (T17)', async ({
	page,
	site,
}) => {
	await page.goto('app?sample=ui-basic&mode=visual');
	await scheduled(page);
	await readyOffline(page);
	expect(await controllerBuild(page)).toBe(own);
	site.override('sw.js', nextServiceWorker());
	site.override('version.json', JSON.stringify({ id: NEXT, builtAt: '2099-12-31T23:59:00Z' }));
	await openSettings(page);
	const updates = page.getByTestId('settings-section-updates');
	await updates.getByRole('button', { name: strings.update.check }).click();
	await expect.poll(() => waitingState(page), { timeout: READY_TIMEOUT_MS }).toBe('installed');
	await expect(updates.getByTestId('settings-update-state')).toHaveText(strings.update.available);
	// Reload stores what autosave holds, then goes through the waiting worker.
	const loaded = page.waitForEvent('load');
	await updates.getByTestId('settings-reload').click();
	await loaded;
	await scheduled(page);
	expect(await controllerBuild(page)).toBe(NEXT);
});

test('offline, Reload with a newer build announced and no worker waiting keeps the app offline (review B1)', async ({
	page,
	context,
	site,
}, info) => {
	const phone = info.project.name !== 'desktop';
	page.on('dialog', (d) => void d.accept());
	await page.goto('app?sample=ui-basic&mode=visual');
	await scheduled(page);
	await readyOffline(page);
	// The deploy is announced but its worker never arrives: a CDN still serves the old sw.js, or the
	// new worker's install failed.
	site.override('version.json', JSON.stringify({ id: NEXT, builtAt: '2099-12-31T23:59:00Z' }));
	await checkForUpdates(page, phone);
	if (!phone) await page.keyboard.press('Escape');
	const reload = await newVersionReload(page, phone);
	await expect(reload).toBeVisible();
	await context.setOffline(true);
	await reload.click();
	// Nothing newer can come offline: the app and its service worker stay, and it opens offline.
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready');
	expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()))).toBe(
		true,
	);
	const next = await context.newPage();
	await next.goto('app/');
	await scheduled(next);
});

test('a tab of the old build keeps its own files when another tab updates (review M1)', async ({
	page,
	context,
	site,
}, info) => {
	const phone = info.project.name !== 'desktop';
	// A lazy chunk of this build that the next build renames, kept out of the HTTP cache, so offline
	// only a service worker cache can give it.
	const chunk = fs
		.readdirSync(path.join(DIST, '_astro'))
		.find((f) => f.startsWith('ResourcesView.') && f.endsWith('.js'));
	expect(chunk).toBeDefined();
	const rel = `_astro/${chunk!}`;
	site.override(rel, fs.readFileSync(path.join(DIST, rel)), 'text/javascript', 'no-store');
	await page.goto('app?sample=ui-basic&mode=visual');
	await scheduled(page);
	await readyOffline(page);
	const b = await context.newPage();
	await b.goto('app?sample=ui-basic&mode=visual');
	await scheduled(b);

	site.override('sw.js', nextServiceWorker(site.base + rel));
	site.override('version.json', JSON.stringify({ id: NEXT, builtAt: '2099-12-31T23:59:00Z' }));
	await checkForUpdates(page, phone);
	await expect.poll(() => waitingState(page), { timeout: READY_TIMEOUT_MS }).toBe('installed');
	if (!phone) await page.keyboard.press('Escape');
	const loaded = page.waitForEvent('load');
	await (await newVersionReload(page, phone)).click();
	await loaded;
	await scheduled(page);
	expect(await controllerBuild(page)).toBe(NEXT);

	// B still runs the first build under the new worker: it offers the reload, and its build's files
	// stay cached while it is open.
	await expect(offered(b, phone)).toBeVisible();
	expect((await cacheNames(b)).some((n) => n.endsWith(own))).toBe(true);
	await context.setOffline(true);
	const loadedChunk = await b.evaluate(async (u) => {
		try {
			await import(/* @vite-ignore */ u);
			return 'loaded';
		} catch (e) {
			return `failed: ${String(e)}`;
		}
	}, site.base + rel);
	expect(loadedChunk).toBe('loaded');
});

test('a tab opened while a new worker waits leaves the new build whole: after Reload it opens offline (re-review B1)', async ({
	page,
	context,
	site,
}, info) => {
	const phone = info.project.name !== 'desktop';
	await page.goto('app?sample=ui-basic&mode=visual');
	await scheduled(page);
	await readyOffline(page);
	site.override('sw.js', nextServiceWorker());
	site.override('version.json', JSON.stringify({ id: NEXT, builtAt: '2099-12-31T23:59:00Z' }));
	await checkForUpdates(page, phone);
	await expect.poll(() => waitingState(page), { timeout: READY_TIMEOUT_MS }).toBe('installed');
	if (!phone) await page.keyboard.press('Escape');
	expect(await cacheNames(page)).toContain(appCacheName(NEXT, site.base));

	// A second tab opens meanwhile: it says its build to the worker that serves it, which answers
	// once it has tidied. The waiting build's caches must survive that.
	const b = await context.newPage();
	await b.goto('app?sample=ui-basic&mode=visual');
	await scheduled(b);
	await readyOffline(b);
	expect(await cacheNames(b)).toContain(appCacheName(NEXT, site.base));
	await b.close();

	const loaded = page.waitForEvent('load');
	await (await newVersionReload(page, phone)).click();
	await loaded;
	await scheduled(page);
	expect(await controllerBuild(page)).toBe(NEXT);
	await readyOffline(page);
	await context.setOffline(true);
	const offline = await context.newPage();
	await offline.goto('app/');
	await scheduled(offline);
});

test('ruby.wasm in the other form is put in again in this browser’s form by the next install (T12)', async ({
	page,
	site,
}, info) => {
	const phone = info.project.name !== 'desktop';
	const interp = publishedInterpreter(site.base);
	const uncompressed = keepsUncompressed(page);
	await page.goto('app?sample=ui-basic&mode=visual');
	await scheduled(page);
	await readyOffline(page);
	expect(await engineCacheEntry(page, site.base, interp.url)).toEqual(
		keptEntry(interp, uncompressed),
	);
	// The other form: in Chromium the published file, as T11 kept it (Pages serves it as gzip); in
	// WebKit the uncompressed copy a T12 build kept. The test path is not the service worker's, so
	// the bytes come from the server as published.
	site.override(
		't12-published-interp.gz',
		fs.readFileSync(path.join(DIST, interp.url.slice(site.base.length))),
		'application/gzip',
		'no-store',
	);
	await page.evaluate(
		async ([name, key, from, toWasm]) => {
			const gz = await fetch(from);
			const response = toWasm
				? new Response(
						await new Response(gz.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),
						{ headers: { 'Content-Type': 'application/wasm' } },
					)
				: new Response(await gz.arrayBuffer(), {
						headers: { 'Content-Type': 'application/gzip' },
					});
			await (await caches.open(name)).put(key, response);
		},
		[
			engineCacheName(site.base),
			interp.url,
			`${site.base}t12-published-interp.gz`,
			!uncompressed,
		] as const,
	);
	expect(await engineCacheEntry(page, site.base, interp.url)).toEqual(
		keptEntry(interp, !uncompressed),
	);
	site.override('sw.js', nextServiceWorker());
	site.override('version.json', JSON.stringify({ id: NEXT, builtAt: '2099-12-31T23:59:00Z' }));
	await checkForUpdates(page, phone);
	await expect.poll(() => waitingState(page), { timeout: READY_TIMEOUT_MS }).toBe('installed');
	// The waiting worker's install put it in again, checked, in this browser's form.
	expect(await engineCacheEntry(page, site.base, interp.url)).toEqual(
		keptEntry(interp, uncompressed),
	);
	if (!phone) await page.keyboard.press('Escape');
	const loaded = page.waitForEvent('load');
	const boots = engineBoots(page);
	await (await newVersionReload(page, phone)).click();
	await loaded;
	await scheduled(page);
	await expect.poll(() => boots.length).toBeGreaterThan(0);
	expect(boots.every((b) => b.streamed === uncompressed)).toBe(true);
});
