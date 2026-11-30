// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures of "New file…" (SCREENSHOTS=1; phase-4.md 21, 28; T27b), light and dark, on a desktop
// (1440 x 900), a tablet (820 x 1180 on the desktop project), the Pixel 7 and the iPhone 14: the
// dialog with a name typed, the dialog with a sentence under the name, and the file switcher with a
// file marked "Not included":
// docs/phases/screenshots/phase-4/t27b-<what>-<device>-<scheme>.png. Without SCREENSHOTS=1 the
// tests are skipped (each boots the engine).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { deviceName } from './lib/gantt-rig';
import {
	READY_TIMEOUT_MS,
	createButton,
	dialog,
	fileEntry,
	nameField,
	openDialog,
	openPlan,
	problem,
	press,
} from './lib/new-file-rig';
import { pictureReady } from './lib/settle';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
test.setTimeout(READY_TIMEOUT_MS * 2);
test.skip(!process.env['SCREENSHOTS'], 'pictures only on request');

const file = (what: string, info: TestInfo, scheme: string, device = deviceName(info)): string =>
	path.join(DIR, `t27b-${what}-${device}-${scheme}.png`);

for (const scheme of ['light', 'dark'] as const) {
	test.describe(`New file… (${scheme})`, () => {
		test.beforeEach(async ({ page }, info) => {
			fs.mkdirSync(DIR, { recursive: true });
			await page.emulateMedia({ colorScheme: scheme });
			if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
			await openPlan(page, 'ui-basic');
		});

		/** The dialog as a person fills it: a name without its suffix, then a name the plan refuses. */
		async function pictures(page: Page, info: TestInfo, device?: string): Promise<void> {
			await openDialog(page, info);
			await nameField(page).fill('team');
			await expect(createButton(page)).toBeEnabled();
			await pictureReady(page);
			await page.screenshot({ path: file('dialog', info, scheme, device) });
			await nameField(page).fill('lib/people');
			await expect(problem(page)).not.toHaveText('');
			await expect(createButton(page)).toBeDisabled();
			await pictureReady(page);
			await page.screenshot({ path: file('dialog-problem', info, scheme, device) });
			await press(info, dialog(page).getByRole('button', { name: 'Cancel' }));
			await expect(dialog(page)).toBeHidden();
		}

		test('the dialog', async ({ page }, info) => {
			await pictures(page, info);
			if (info.project.name !== 'desktop') return;
			await page.setViewportSize({ width: 820, height: 1180 });
			await pictures(page, info, 'tablet');
		});

		test('the switcher with a file that is not included', async ({ page }, info) => {
			await openDialog(page, info);
			await nameField(page).fill('team');
			await press(info, createButton(page));
			await expect(dialog(page)).toBeHidden();
			await page.getByTestId('undo').click();
			await expect(fileEntry(page, info, 'team.tji')).toBeAttached();
			// The kept file is the open one, so that a phone's select shows its mark too.
			if (info.project.name === 'desktop') await fileEntry(page, info, 'team.tji').click();
			else await page.getByRole('combobox', { name: 'File' }).selectOption('team.tji');
			await expect(page.getByText('Not included', { exact: true })).toBeVisible();
			await pictureReady(page);
			await page.screenshot({ path: file('switcher', info, scheme) });
			if (info.project.name !== 'desktop') return;
			await page.setViewportSize({ width: 820, height: 1180 });
			await pictureReady(page);
			await page.screenshot({ path: file('switcher', info, scheme, 'tablet') });
		});
	});
}
