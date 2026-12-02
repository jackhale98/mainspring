// SPDX-License-Identifier: GPL-2.0-or-later
// The app opens and schedules offline after one visit (phase-4.md 16.2, the second gate
// criterion; 9.1; 13.2), on desktop, Pixel 7 and iPhone 14, against the production build with
// service workers allowed (lib/sw-rig.ts). The steps are lib/offline-scenario.ts; the same run
// under /mainspring/ is tests/base-path/offline.spec.ts. Timings from the cache go to
// test-results/offline.json.
//
// The engine cache over the quota (phase-4.md 9.3, 9.4; T12): Chromium keeps ruby.wasm uncompressed,
// 30.6 MB in place of 9.1 MB (WebKit keeps the published file, so there the first test shows only
// that nothing changes). A sw.js whose writes of it fail as over the quota (sw-rig
// `quotaServiceWorker`) shows that the published file is kept instead and the app still opens
// offline, and that a first install that cannot keep the engine at all says so (review L5).
import type { Page } from '@playwright/test';
import { settingsStrings } from '../../src/lib/strings-settings';
import { offlineCommitScenario, offlineScenario } from './lib/offline-scenario';
import { skipOnWebKitIfAllowlisted } from './lib/webkit-allowlist';
import {
	closeSettings,
	engineBoots,
	engineCacheEntry,
	expect,
	openSettings,
	publishedInterpreter,
	quotaServiceWorker,
	readyOffline,
	test,
} from './lib/sw-rig';
import { READY_TIMEOUT_MS, strip } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 4);

test('after one visit the app opens, schedules and keeps an edit offline', async ({
	context,
	page,
	site,
}, info) => {
	await offlineScenario({ context, page, site }, info);
});

test('a commit made offline is queued, and pushed back online (16.2 step 5)', async ({
	context,
	page,
	site,
	github,
}, info) => {
	// WebKit in Playwright does not route a request the service worker passes on: the fake GitHub
	// cannot answer there (webkit-allowlist.ts, 'webkit-sw').
	skipOnWebKitIfAllowlisted(info);
	await offlineCommitScenario({ context, page, site, github });
});

const START = 'app?sample=ui-basic&mode=visual';

async function scheduled(page: Page): Promise<void> {
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

test('over the quota, the published engine file is kept and the app still opens offline (9.4)', async ({
	context,
	page,
	site,
}) => {
	site.override('sw.js', quotaServiceWorker('uncompressed'));
	const interp = publishedInterpreter(site.base);
	await page.goto(START);
	await scheduled(page);
	await readyOffline(page);
	expect(await engineCacheEntry(page, site.base, interp.url)).toEqual({
		bytes: interp.bytes,
		type: 'application/gzip',
	});
	await context.setOffline(true);
	const offline = await context.newPage();
	const boots = engineBoots(offline);
	await offline.goto(START);
	await scheduled(offline);
	// The worker gunzipped the published file, as before T12 (WebKit keeps that file in any case).
	await expect.poll(() => boots.length).toBeGreaterThan(0);
	expect(boots.every((b) => !b.streamed)).toBe(true);
});

test('a first install that cannot keep the engine says the app is not available offline (L5)', async ({
	page,
	site,
}) => {
	site.override('sw.js', quotaServiceWorker('every'));
	await page.goto(START);
	await scheduled(page);
	await openSettings(page);
	await expect(page.getByTestId('settings-offline')).toHaveText(settingsStrings.offline.failed, {
		timeout: READY_TIMEOUT_MS,
	});
	await closeSettings(page);
	expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
});
