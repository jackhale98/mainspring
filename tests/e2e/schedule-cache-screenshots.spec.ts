// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures of the engine details after a plan was reopened from the last-schedule cache (SCREENSHOTS=1;
// ADR-0015 #10; phase-4.md 35.3 A9, T28), light and dark, on desktop, Pixel 7 and iPhone 14:
// docs/phases/screenshots/phase-4/t28-reused-<device>-<scheme>.png. Without SCREENSHOTS=1 the tests are
// skipped (each boots the engine). The behaviour itself is tested in schedule-cache.spec.ts.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { deviceName, isTouch } from './lib/gantt-rig';
import { openFilesVia, openWithHooks } from './lib/folder-rig';
import { pictureReady } from './lib/settle';
import { READY_TIMEOUT_MS, strip } from './lib/text-mode';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
const FIXED = path.join(REPO, 'tests/fixtures/ui/cache/fixed-now.tjp');
test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);
test.skip(!process.env['SCREENSHOTS'], 'pictures only on request');

async function ready(page: Page): Promise<void> {
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

/** Whether the cache holds an entry for a stored plan (the writer waits 2 s after the result). */
const stored = (page: Page): Promise<boolean> =>
	page.evaluate(async () => {
		if (!(await indexedDB.databases()).some((d) => d.name === 'mainspring-schedules')) return false;
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const r = indexedDB.open('mainspring-schedules');
			r.onsuccess = () => resolve(r.result);
			r.onerror = () => reject(r.error);
		});
		const keys = db.objectStoreNames.contains('last')
			? await new Promise<string[]>((resolve) => {
					const q = db.transaction('last').objectStore('last').getAllKeys();
					q.onsuccess = () => resolve(q.result as string[]);
				})
			: [];
		db.close();
		return keys.some((k) => !k.startsWith('sample:'));
	});

for (const scheme of ['light', 'dark'] as const) {
	test(`the engine details of a reused schedule (${scheme})`, async ({ page }, info) => {
		fs.mkdirSync(DIR, { recursive: true });
		await page.emulateMedia({ colorScheme: scheme });
		await openWithHooks(page, 'ui-basic');
		await openFilesVia(page, [FIXED]);
		await ready(page);
		await expect.poll(() => stored(page), { timeout: 30_000 }).toBe(true);

		await page.goto('/app?mode=visual');
		await ready(page);
		const button = isTouch(info)
			? page.getByTestId('status-button')
			: page.getByTestId('engine-info');
		await button.click();
		await expect(page.getByTestId('engine-info-details')).toContainText('Reused the last schedule');
		await pictureReady(page);
		await page.screenshot({
			path: path.join(DIR, `t28-reused-${deviceName(info)}-${scheme}.png`),
		});
	});
}
