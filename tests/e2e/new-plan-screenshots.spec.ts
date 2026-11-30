// SPDX-License-Identifier: GPL-2.0-or-later
// Screenshots of "New plan…" (phase-3.md T4), light and dark, on the desktop (1440 x 860, device
// scale factor 2), the Pixel 7 and the iPhone 14 emulations: the plan chooser (opened with the chip, T15:
// New plan… first, then Files and the Samples), the New plan sheet, and the empty state right after
// Create (also the phone's Plan tab); and the sheet on a 360 x 780 phone (light). Run with
// SCREENSHOTS=1; it writes docs/phases/screenshots/phase-3/new-plan-<what>-<device>-<light|dark>.png.
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { READY_TIMEOUT_MS, deviceName, isTouch } from './lib/gantt-rig';
import { chooseNewPlan, closeChooser, openChooser } from './lib/plan-chooser';
import { pictureReady } from './lib/settle';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-3');

test.describe('new plan screenshots', () => {
	test.skip(!process.env['SCREENSHOTS'], 'set SCREENSHOTS=1 to write docs/phases/screenshots');
	test.setTimeout(READY_TIMEOUT_MS * 2);

	const sheet = (page: Page) => page.getByRole('dialog', { name: 'New plan' });

	async function shoot(page: Page, device: string, what: string): Promise<void> {
		for (const scheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			await pictureReady(page);
			await page.screenshot({ path: path.join(DIR, `new-plan-${what}-${device}-${scheme}.png`) });
		}
		await page.emulateMedia({ colorScheme: 'light' });
		await pictureReady(page);
	}

	async function open(page: Page): Promise<void> {
		await page.goto('/app?sample=poc-sample&mode=visual&hooks=edits,gantt');
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await expect(page.getByRole('group', { name: 'Plan status' })).toContainText('Scheduled', {
			timeout: READY_TIMEOUT_MS,
		});
	}

	async function run(page: Page, device: string, touch: boolean): Promise<void> {
		await open(page);
		await openChooser(page);
		await pictureReady(page);
		await shoot(page, device, 'chooser');
		await closeChooser(page);

		await chooseNewPlan(page);
		await expect(sheet(page)).toBeVisible();
		await pictureReady(page);
		await sheet(page).getByLabel('Name', { exact: true }).fill('Website relaunch');
		await sheet(page).getByLabel('Start').fill('2026-11-16');
		await sheet(page).getByLabel('Time zone').selectOption({ label: 'Europe/Berlin' });
		await shoot(page, device, 'sheet');

		const create = sheet(page).getByRole('button', { name: 'Create' });
		if (touch) await create.tap();
		else await create.click();
		await expect(sheet(page)).toBeHidden();
		await expect(page.getByTestId('empty-state')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await expect(page.getByRole('group', { name: 'Plan status' })).toContainText('No tasks yet', {
			timeout: READY_TIMEOUT_MS,
		});
		await pictureReady(page);
		await shoot(page, device, 'empty-state');
		if (touch) {
			// The phone's Plan tab shows the same empty state.
			await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
			await expect(page.locator('#panel-plan').getByTestId('empty-state')).toBeVisible();
			await pictureReady(page);
			await page.screenshot({
				path: path.join(DIR, `new-plan-empty-plan-tab-${device}-light.png`),
			});
		}
	}

	test.describe('desktop', () => {
		test.use({ deviceScaleFactor: 2 });
		test('chooser, sheet, empty state', async ({ page }, info) => {
			test.skip(info.project.name !== 'desktop');
			await page.setViewportSize({ width: 1440, height: 860 });
			await run(page, 'desktop', false);
		});
	});

	test.describe('phones', () => {
		test('chooser, sheet, empty state', async ({ page }, info) => {
			test.skip(!isTouch(info));
			await run(page, deviceName(info), true);
		});

		test.describe('360 x 780', () => {
			test.use({ deviceScaleFactor: 2 });
			test('sheet', async ({ page }, info) => {
				test.skip(info.project.name !== 'pixel-7');
				await page.setViewportSize({ width: 360, height: 780 });
				await open(page);
				await chooseNewPlan(page);
				await expect(sheet(page)).toBeVisible();
				await pictureReady(page);
				await sheet(page).getByLabel('Name', { exact: true }).fill('Website relaunch');
				await sheet(page).getByLabel('Start').fill('2026-11-16');
				await sheet(page).getByLabel('Time zone').selectOption({ label: 'Europe/Berlin' });
				await page.screenshot({ path: path.join(DIR, 'new-plan-sheet-phone-360-light.png') });
			});
		});
	});
});
