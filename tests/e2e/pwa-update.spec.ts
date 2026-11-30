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
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { strings } from '../../src/lib/strings';
import { hasFolderApi, withPicker } from './lib/folder-rig';
import { cacheNames, controllerBuild, DIST, expect, readyOffline, test } from './lib/sw-rig';
import { READY_TIMEOUT_MS, strip } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 3);

const NEXT = 'ffffffff-209912312359';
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
	const engine = await page.evaluate(async () =>
		(await (await caches.open('mainspring-engine')).keys()).map((r) => r.url).sort(),
	);
	expect(engine).toHaveLength(3);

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
		const names = await cacheNames(page);
		expect(names).toContain(`mainspring-app-${NEXT}`);
		expect(names).not.toContain(`mainspring-app-${own}`);
		// The engine the two builds share stays cached: nothing was fetched again.
		expect(
			await page.evaluate(async () =>
				(await (await caches.open('mainspring-engine')).keys()).map((r) => r.url).sort(),
			),
		).toEqual(engine);
		await expect
			.poll(() =>
				page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting),
			)
			.toBe(false);
	});
});
