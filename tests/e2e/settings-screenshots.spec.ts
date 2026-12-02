// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures of Settings and the install hint (SCREENSHOTS=1; phase-4.md 9.2, 11.1, 18.21; T17), light
// and dark, on a desktop (1440 px), a tablet (820 x 1180 on the desktop project), the Pixel 7 and the
// iPhone 14: Settings with Install app offered (and, where folders exist, the folder toggle), Settings
// as an iPhone shows it (the Add to Home Screen steps, with a GitHub account listed), its lower half
// scrolled into view, and the hint under the top bar in both forms:
// docs/phases/screenshots/phase-4/t17-<what>-<device>-<scheme>.png. Without SCREENSHOTS=1 the tests
// are skipped (each boots the engine).
import fs from 'node:fs';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './lib/fixtures';
import { REPO } from '../golden/corpus';
import { deviceName } from './lib/gantt-rig';
import { openSheet, seed as seedGitHub, signInWith } from './lib/github-ui';
import { asApple } from './lib/plan-chooser';
import { pictureReady } from './lib/settle';
import {
	hint,
	keepPlan,
	offerInstall,
	openSettingsFromDetails,
	openSettingsFromPanel,
	settings,
	stubInstallPrompt,
} from './lib/settings-rig';
import { READY_TIMEOUT_MS, openApp } from './lib/text-mode';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);
test.skip(!process.env['SCREENSHOTS'], 'pictures only on request');

const file = (what: string, info: TestInfo, scheme: string, device = deviceName(info)): string =>
	path.join(DIR, `t17-${what}-${device}-${scheme}.png`);

/** Each picture, at each size of the project (the desktop project also does a tablet). */
async function each(
	page: Page,
	info: TestInfo,
	body: (device: string, tablet: boolean) => Promise<void>,
): Promise<void> {
	await body(deviceName(info), false);
	if (info.project.name !== 'desktop') return;
	await page.setViewportSize({ width: 820, height: 1180 });
	await body('tablet', true);
	await page.setViewportSize({ width: 1440, height: 900 });
}

async function open(page: Page): Promise<void> {
	await openApp(page, 'ui-basic');
}

/** Scrolls the sheet's body to its end, for the lower half. */
async function scrollEnd(page: Page): Promise<void> {
	await settings(page).evaluate((dialog) => {
		const body = dialog.querySelector('[data-testid="settings-body"]');
		let el: HTMLElement | null = body as HTMLElement | null;
		while (el && el !== dialog && el.scrollHeight <= el.clientHeight) el = el.parentElement;
		(el ?? dialog).scrollTo({ top: 1e6 });
	});
}

for (const scheme of ['light', 'dark'] as const) {
	test.describe(`Settings (${scheme})`, () => {
		test.beforeEach(async ({ page }, info) => {
			fs.mkdirSync(DIR, { recursive: true });
			await page.emulateMedia({ colorScheme: scheme });
			await stubInstallPrompt(page);
			if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
		});

		test('Settings, with Install app offered', async ({ page }, info) => {
			await open(page);
			await offerInstall(page);
			await each(page, info, async (device) => {
				await openSettingsFromPanel(page);
				await pictureReady(page);
				await page.screenshot({ path: file('settings', info, scheme, device) });
				await scrollEnd(page);
				await pictureReady(page);
				await page.screenshot({ path: file('settings-more', info, scheme, device) });
				await page.keyboard.press('Escape');
				await expect(settings(page)).toBeHidden();
			});
		});

		test('Settings as an iPhone shows it, with an account', async ({ page, github }, info) => {
			seedGitHub(github);
			await asApple(page, 'iphone');
			await open(page);
			await openSheet(page, 'open-github');
			await signInWith(page);
			await page.keyboard.press('Escape');
			await each(page, info, async (device) => {
				await openSettingsFromDetails(page);
				await expect(page.getByTestId('settings-ios-steps')).toBeVisible();
				await pictureReady(page);
				await page.screenshot({ path: file('settings-ios', info, scheme, device) });
				await page.keyboard.press('Escape');
				await expect(settings(page)).toBeHidden();
			});
		});

		test('the hint, for Install app and for the Home Screen', async ({ page }, info) => {
			await open(page);
			await keepPlan(page);
			await page.reload();
			await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
				timeout: READY_TIMEOUT_MS,
			});
			await offerInstall(page);
			await expect(hint(page)).toBeVisible();
			await each(page, info, async (device) => {
				await pictureReady(page);
				await page.screenshot({ path: file('hint', info, scheme, device) });
			});
		});

		test('the hint on an iPhone', async ({ page }, info) => {
			await asApple(page, 'iphone');
			await open(page);
			await keepPlan(page);
			await page.reload();
			await expect(hint(page)).toBeVisible({ timeout: READY_TIMEOUT_MS });
			await each(page, info, async (device) => {
				await pictureReady(page);
				await page.screenshot({ path: file('hint-ios', info, scheme, device) });
			});
		});
	});
}
