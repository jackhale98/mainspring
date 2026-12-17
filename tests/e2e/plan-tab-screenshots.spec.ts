// SPDX-License-Identifier: GPL-2.0-or-later
// Screenshots of the phone's Plan tab with a task selected and its own "Show in text" button
// (polish 23), light and dark, on the Pixel 7 and iPhone 14 emulations. Run with SCREENSHOTS=1; it
// writes docs/phases/screenshots/phase-4/polish23-plan-tab-selected-<device>-<light|dark>.png.
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { READY_TIMEOUT_MS, Rig, deviceName, isTouch } from './lib/gantt-rig';
import { pictureReady } from './lib/settle';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');

test.describe('plan tab screenshots', () => {
	test.skip(!process.env['SCREENSHOTS'], 'set SCREENSHOTS=1 to write docs/phases/screenshots');
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('a selected row with Show in text', async ({ page }, info) => {
		test.skip(!isTouch(info), 'the phone layout');
		await Rig.open(page, info);
		await page.getByRole('tab', { name: 'Plan', exact: true }).tap();
		const plan = page.locator('#panel-plan');
		await expect(plan.getByRole('treeitem').first()).toBeVisible();
		await plan.locator('[role="treeitem"][data-key="task:design"]').tap();
		await expect(plan.getByRole('button', { name: /in text$/ })).toBeVisible();
		for (const scheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			await pictureReady(page);
			await page.screenshot({
				path: path.join(DIR, `polish23-plan-tab-selected-${deviceName(info)}-${scheme}.png`),
			});
		}
	});
});
