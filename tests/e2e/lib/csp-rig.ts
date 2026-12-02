// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the CSP specs share (phase-4.md 10.2, 13.2; T19): tests/e2e/csp.spec.ts on the three
 * projects, and tests/base-path/csp.spec.ts under /mainspring/ (the GitHub Pages build).
 *
 * - **Two sites per worker**, both serving the built `dist/` under the base it was built with
 *   (sw-rig.ts): `meta` as GitHub Pages serves it (the pages carry the policy in a `<meta>` tag), and
 *   `header` with the build's `_headers` applied to every response, as Cloudflare sends it. A test
 *   picks one with the `delivery` option; `baseURL` is that site.
 * - **`csp`** (automatic): lib/csp-watch.ts on the test's context. The test fails at its end on
 *   anything the enforced policy refused, and its counts per step go to test-results/csp/.
 * - **`serviceWorkerFlow`**: a first visit from the landing page, the engine's boot, a schedule;
 *   ready offline, an update taken with Reload (the engine then boots from the engine cache, compiled
 *   as it streams in Chromium: T12), and the app reopened offline. Only relative URLs, so it runs
 *   under any base. Needs `serviceWorkers: 'allow'`.
 *
 * CSP_STYLE_REPORT=1 also sends, on the `header` site, a report-only policy without 'unsafe-inline'
 * for styles: what it reports is recorded as `reportOnly` and fails nothing (the measurement of
 * phase-4.md 10.2, "whether style-src can drop 'unsafe-inline'").
 */
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Page, TestInfo } from '@playwright/test';
import { strings } from '../../../src/lib/strings';
import { test as base, expect } from './fixtures';
import { CspWatch } from './csp-watch';
import {
	DIST,
	closeAppDetails,
	controllerBuild,
	engineBoots,
	keepsUncompressed,
	openAppDetails,
	readyOffline,
	startSite,
	type Site,
} from './sw-rig';
import { READY_TIMEOUT_MS, strip } from './text-mode';

export type Delivery = 'meta' | 'header';
export const DELIVERIES: readonly Delivery[] = ['meta', 'header'];
export const deliveryName = (d: Delivery): string =>
	d === 'meta' ? 'a meta tag (Pages)' : 'a header (_headers)';

const STYLE_REPORT = process.env['CSP_STYLE_REPORT'] === '1';
const STYLE_PROBE = {
	'Content-Security-Policy-Report-Only': "style-src 'self'; style-src-attr 'none'",
};

export const test = base.extend<
	{ delivery: Delivery; site: Site; csp: CspWatch },
	{ sites: Record<Delivery, Site> }
>({
	delivery: ['meta', { option: true }],
	sites: [
		async ({}, use) => {
			const meta = await startSite(DIST);
			const header = await startSite(DIST, {
				headers: true,
				...(STYLE_REPORT ? { extra: STYLE_PROBE } : {}),
			});
			await use({ meta, header });
			await Promise.all([meta.close(), header.close()]);
		},
		{ scope: 'worker' },
	],
	site: async ({ sites, delivery }, use) => {
		const site = sites[delivery];
		site.clear();
		await use(site);
		site.clear();
	},
	baseURL: async ({ site }, use) => use(site.url),
	csp: [
		async ({ context, delivery }, use, info) => {
			const watch = new CspWatch();
			await watch.attach(context);
			await use(watch);
			watch.write(info, delivery);
			expect(
				watch.refused().map((e) => `${e.kind}: ${e.text}`),
				'what the policy refused',
			).toEqual([]);
		},
		{ auto: true },
	],
});
export { expect };

export async function scheduled(page: Page): Promise<void> {
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

/** The second build: the same site with another build id in sw.js and version.json (pwa-update.spec.ts). */
const NEXT = 'ffffffff-209912312359';

/** The service worker flow (module comment), each part a step of `csp`. */
export async function serviceWorkerFlow(
	{
		context,
		page,
		site,
		csp,
		delivery,
	}: { context: BrowserContext; page: Page; site: Site; csp: CspWatch; delivery: Delivery },
	info: TestInfo,
): Promise<void> {
	const phone = info.project.name !== 'desktop';
	const own = (
		JSON.parse(fs.readFileSync(path.join(DIST, 'version.json'), 'utf8')) as { id: string }
	).id;
	const landing = await page.goto('./');
	expect(!!landing?.headers()['content-security-policy']).toBe(delivery === 'header');
	await expect(page.getByRole('link', { name: 'Open the app' }).first()).toBeVisible();
	csp.step('first visit: the landing page');

	await page.getByRole('link', { name: 'Open the app' }).first().click();
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	csp.step('engine boot');
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
	csp.step('a schedule');

	await readyOffline(page);
	expect(await controllerBuild(page)).toBe(own);
	csp.step('service worker: ready offline');

	const sw = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
	site.override('sw.js', sw.replaceAll(own, NEXT));
	site.override('version.json', JSON.stringify({ id: NEXT, builtAt: '2099-12-31T23:59:00Z' }));
	await openAppDetails(page);
	await page
		.getByTestId('engine-info-details')
		.getByRole('button', { name: strings.update.check })
		.click();
	await expect
		.poll(
			() =>
				page.evaluate(
					async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state ?? null,
				),
			{ timeout: READY_TIMEOUT_MS },
		)
		.toBe('installed');
	if (!phone) await closeAppDetails(page);
	const reload = phone
		? page.getByRole('button', { name: 'New version · Reload' })
		: page.getByRole('button', { name: /new version of Mainspring is available/ });
	if (phone && !(await reload.isVisible())) await page.getByTestId('status-button').click();
	const loaded = page.waitForEvent('load');
	const boots = engineBoots(page);
	await reload.click();
	await loaded;
	await scheduled(page);
	expect(await controllerBuild(page)).toBe(NEXT);
	// The engine booted from the engine cache: in Chromium compiled as it streamed (T12), under the
	// policy too; WebKit keeps the published file and gunzips it.
	await expect.poll(() => boots.length).toBeGreaterThan(0);
	expect(boots.map((b) => b.streamed)).toEqual(boots.map(() => keepsUncompressed(page)));
	csp.step('an update taken with Reload');

	await readyOffline(page);
	await context.setOffline(true);
	const offline = await context.newPage();
	await offline.goto('app/');
	await scheduled(offline);
	expect(await offline.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
	csp.step('offline reopen');
}
