// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures of the plan chooser and its questions (SCREENSHOTS=1; phase-4.md 11.1, 18.11, 18.22, T15),
// light and dark, on a desktop (1440 x 900), a tablet (820 x 1180 on the desktop project), the Pixel 7
// and the iPhone 14: the chooser open (a plan kept here, the Open and save group, the samples), the "Which
// plan?" dialog when opened files hold two plans, and the question before Save to… or Export writes a
// file that had bytes that are not UTF-8:
// docs/phases/screenshots/phase-4/t15-<what>-<device>-<scheme>.png. Without SCREENSHOTS=1 the tests
// are skipped (each boots the engine).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { fixturePath, openFilesVia, pressExport } from './lib/folder-rig';
import { deviceName } from './lib/gantt-rig';
import { modKey } from './lib/keys';
import { asProjectDevice, chip, chooserPanel, closeChooser, openChooser } from './lib/plan-chooser';
import { pictureReady } from './lib/settle';
import { READY_TIMEOUT_MS, editor, openApp, strip } from './lib/text-mode';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);
test.skip(!process.env['SCREENSHOTS'], 'pictures only on request');

const file = (what: string, info: TestInfo, scheme: string, device = deviceName(info)): string =>
	path.join(DIR, `t15-${what}-${device}-${scheme}.png`);

/** A change, so that the plan is kept here and the chooser has a "Your plans" group to show. */
async function keepCopy(page: Page): Promise<void> {
	await editor(page).click();
	await page.keyboard.press(`${await modKey(page)}+Home`);
	await page.keyboard.insertText('# kept\n');
	await expect(page).not.toHaveURL(/[?&]sample=/, { timeout: 10_000 });
}

for (const scheme of ['light', 'dark'] as const) {
	test.describe(`the plan chooser (${scheme})`, () => {
		test.beforeEach(async ({ page }, info) => {
			fs.mkdirSync(DIR, { recursive: true });
			await page.emulateMedia({ colorScheme: scheme });
			// The iPhone picture is an iPhone's chooser (no folder import).
			await asProjectDevice(page, info);
			if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
		});

		test('the chooser', async ({ page }, info) => {
			await openApp(page, 'ui-basic');
			await keepCopy(page);
			await openChooser(page);
			await pictureReady(page);
			await page.screenshot({ path: file('chooser', info, scheme) });
			await closeChooser(page);
			if (info.project.name !== 'desktop') return;
			await page.setViewportSize({ width: 820, height: 1180 });
			await chip(page).click();
			await expect(chooserPanel(page)).toBeVisible();
			await pictureReady(page);
			await page.screenshot({ path: file('chooser', info, scheme, 'tablet') });
			await page.keyboard.press('Escape');
			await page.setViewportSize({ width: 1440, height: 900 });
		});

		test('which plan?', async ({ page }, info) => {
			await openApp(page, 'ui-basic');
			await openFilesVia(page, [
				fixturePath('several', 'alpha.tjp'),
				fixturePath('several', 'beta.tjp'),
			]);
			await expect(page.getByTestId('plan-question')).toBeVisible();
			await pictureReady(page);
			await page.screenshot({ path: file('which-plan', info, scheme) });
			await page.getByTestId('plan-question').getByRole('button', { name: 'Cancel' }).click();
		});

		test('the question about bytes that are not text', async ({ page }, info) => {
			await openApp(page, 'ui-basic');
			await openFilesVia(page, [
				fixturePath('invalid-utf8', 'plan.tjp'),
				fixturePath('invalid-utf8', 'notes.tji'),
			]);
			await expect(chip(page)).toContainText('plan');
			// Settled first: a plan that is still opening is not what a person exports.
			await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
			await pressExport(page);
			await expect(page.getByTestId('lossy-question')).toBeVisible();
			await pictureReady(page);
			await page.screenshot({ path: file('lossy', info, scheme) });
			await page.getByTestId('lossy-question').getByRole('button', { name: 'Cancel' }).click();
		});
	});
}
