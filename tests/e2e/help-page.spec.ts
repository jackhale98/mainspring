// SPDX-License-Identifier: GPL-2.0-or-later
// The help page "Where your plans live" (phase-4.md T25), on desktop, Pixel 7 and iPhone 14:
// - the static page renders from docs/help/where-your-plans-live.md (the single source), in light and
//   dark, links home and to the app under the base path, fits the screen without sideways scrolling,
//   ships no script of its own and passes axe;
// - Settings (Storage) links to it, in a new tab, and the open plan and the sheet stay where they are;
// - the landing page's FAQ answer "Where do my plans live?" links to it;
// - after one visit it opens offline (the service worker precaches every page of the build).
// The same page under a base path: tests/base-path/pages.spec.ts.
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { helpStrings } from '../../src/lib/strings-help';
import { settingsStrings as S } from '../../src/lib/strings-settings';
import { expect, test } from './lib/fixtures';
import { openSettingsFromPanel, settings } from './lib/settings-rig';
import { expect as swExpect, readyOffline, test as swTest } from './lib/sw-rig';
import { READY_TIMEOUT_MS, openApp, strip } from './lib/text-mode';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PAGE = S.storage.helpPath;
const SOURCE = readFileSync(
	path.join(process.cwd(), 'docs', 'help', 'where-your-plans-live.md'),
	'utf8',
);
/** The headings of the Markdown, which the page must show: its single source. */
const HEADINGS = [...SOURCE.matchAll(/^(#{1,2}) (.+)$/gm)].map((m) => ({
	level: m[1]!.length,
	text: m[2]!,
}));

/** The base path of the site under test (`/`, or `/mainspring/` in the base-path run). */
const baseOf = (page: Page): string => new URL('./', page.url()).pathname;

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

test.describe('the page', () => {
	for (const scheme of ['light', 'dark'] as const) {
		test(`renders its Markdown source (${scheme})`, async ({ page, baseURL }) => {
			await page.emulateMedia({ colorScheme: scheme });
			await page.goto(PAGE);
			const base = new URL(baseURL ?? 'http://localhost/').pathname;
			await expect(page).toHaveTitle(`Where your plans live · ${helpStrings.titleSuffix}`);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(HEADINGS[0]!.text);
			const h2 = HEADINGS.filter((h) => h.level === 2).map((h) => h.text);
			expect(h2.length).toBeGreaterThan(5);
			await expect(page.getByRole('heading', { level: 2 })).toHaveText(h2);
			// The page's own words survive: a list item and an inline code span.
			await expect(page.getByText('Two tabs cannot edit the same plan.')).toBeVisible();
			await expect(page.locator('article code', { hasText: '.tjp' }).first()).toBeVisible();

			// Light: enamel; dark: the midnight dial, as on the landing page.
			const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
			expect(ground).toBe(scheme === 'light' ? 'rgb(248, 245, 238)' : 'rgb(13, 17, 23)');

			// Links go home and to the app under the base path.
			await expect(page.getByRole('link', { name: helpStrings.nav.home })).toHaveAttribute(
				'href',
				base,
			);
			await expect(page.getByRole('link', { name: helpStrings.nav.openApp })).toHaveAttribute(
				'href',
				`${base}app`,
			);
			await expect(page.getByRole('contentinfo')).toContainText('GNU GPL, version 2 or');
		});

		test(`fits the screen, ships no script and passes axe (${scheme})`, async ({ page }) => {
			await page.emulateMedia({ colorScheme: scheme });
			await page.goto(PAGE);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
			);
			expect(overflow).toBeLessThanOrEqual(0);
			// Only the inline theme boot (layouts/Base.astro) is a script.
			expect(await page.locator('script[src]').count()).toBe(0);
			expect(await page.locator('script').count()).toBeLessThanOrEqual(1);
			const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
			expect(
				results.violations.map(
					(v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
				),
			).toEqual([]);
		});
	}

	test('the phone keeps a 16 px gutter', async ({ page }, info) => {
		test.skip(info.project.name === 'desktop', 'a phone layout');
		await page.goto(PAGE);
		const left = await page
			.getByRole('heading', { level: 1 })
			.evaluate((h) => h.getBoundingClientRect().left);
		expect(left).toBeGreaterThanOrEqual(16);
	});
});

test.describe('the links to it', () => {
	test('Settings (Storage) links to it, in a new tab, and the open plan stays', async ({
		page,
	}) => {
		await openApp(page, 'ui-basic');
		await openSettingsFromPanel(page);
		const link = settings(page)
			.getByTestId('settings-section-storage')
			.getByRole('link', { name: S.storage.help });
		await expect(link).toBeVisible();
		await expect(link).toHaveAttribute('href', `${baseOf(page)}${PAGE}`);
		await expect(link).toHaveAttribute('target', '_blank');
		await expect(link).toHaveAttribute('rel', /\bnoopener\b/);
		// The new tab is said to a screen reader too.
		await expect(link).toContainText(S.storage.helpNewTab);

		const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
		await expect(tab.getByRole('heading', { level: 1 })).toHaveText(HEADINGS[0]!.text);
		expect(new URL(tab.url()).pathname).toBe(`${baseOf(page)}${PAGE}`);
		// This tab did not move: the sheet is open over the plan.
		await expect(settings(page)).toBeVisible();
		expect(new URL(page.url()).pathname).toMatch(/\/app\/?$/);
		await tab.close();
	});

	test('the landing page’s FAQ answer links to it', async ({ page }) => {
		await page.goto('./');
		const link = page.getByRole('link', { name: 'Read more about where your plans live' });
		await expect(link).toHaveAttribute('href', `${baseOf(page)}${PAGE}`);
		await link.click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(HEADINGS[0]!.text);
	});
});

swTest.describe('offline', () => {
	swTest.setTimeout(READY_TIMEOUT_MS * 4);

	swTest('after one visit the page opens without a connection', async ({ context, page, site }) => {
		await page.goto('app?sample=ui-basic&mode=visual');
		await swExpect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await swExpect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
		await readyOffline(page);
		const before = site.hits.length;
		await context.setOffline(true);
		try {
			await page.goto(PAGE);
			await swExpect(page.getByRole('heading', { level: 1 })).toHaveText(HEADINGS[0]!.text);
			// Styled from the cache too: the stylesheet is the page's own, not the browser's default.
			const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
			swExpect(ground).not.toBe('rgb(255, 255, 255)');
			// Nothing but the service worker's own update check reached the site.
			const asked = site.hits.slice(before).filter((h) => h !== `${site.base}sw.js`);
			swExpect(asked).toEqual([]);
		} finally {
			await context.setOffline(false);
		}
	});
});
