// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures of the help page "Where your plans live" and of the Settings link to it (SCREENSHOTS=1;
// phase-4.md T25), light and dark: docs/phases/screenshots/phase-4/t25-help-<device>-<scheme>.png (the
// top of the page, then `-more` for the lower half) and t25-help-settings-link-<device>-<scheme>.png
// (Settings, Storage, scrolled to the link). Run on desktop (1440 px), Pixel 7 and iPhone 14. Without
// SCREENSHOTS=1 the tests are skipped (the Settings one boots the engine).
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from '../golden/corpus';
import { settingsStrings as S } from '../../src/lib/strings-settings';
import { expect, test } from './lib/fixtures';
import { deviceName } from './lib/gantt-rig';
import { pictureReady } from './lib/settle';
import { openSettingsFromPanel, settings } from './lib/settings-rig';
import { READY_TIMEOUT_MS, openApp } from './lib/text-mode';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);
test.skip(!process.env['SCREENSHOTS'], 'pictures only on request');

for (const scheme of ['light', 'dark'] as const) {
	test.describe(`help page (${scheme})`, () => {
		test.beforeEach(async ({ page }, info) => {
			fs.mkdirSync(DIR, { recursive: true });
			await page.emulateMedia({ colorScheme: scheme });
			if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
		});

		test('the page', async ({ page }, info) => {
			await page.goto(S.storage.helpPath);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			await pictureReady(page);
			const name = (what: string): string =>
				path.join(DIR, `t25-help-${what}${deviceName(info)}-${scheme}.png`);
			await page.screenshot({ path: name('') });
			await page
				.getByRole('heading', { level: 2, name: 'What the browser may clear' })
				.scrollIntoViewIfNeeded();
			await pictureReady(page);
			await page.screenshot({ path: name('more-') });
		});

		test('the link in Settings', async ({ page }, info) => {
			await openApp(page, 'ui-basic');
			await openSettingsFromPanel(page);
			await settings(page).getByRole('link', { name: S.storage.help }).scrollIntoViewIfNeeded();
			await pictureReady(page);
			await page.screenshot({
				path: path.join(DIR, `t25-help-settings-link-${deviceName(info)}-${scheme}.png`),
			});
		});
	});
}
