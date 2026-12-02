// SPDX-License-Identifier: GPL-2.0-or-later
// Pictures of the GitHub sheet (SCREENSHOTS=1; phase-4.md 7.3, 11.1, 28, 29; T15), light and dark, on a
// desktop (1440 x 900), a tablet (820 x 1180 on the desktop project), the Pixel 7 and the iPhone 14:
// signing in with a token (and with the device flow where the build has a relay), the repositories, the
// branch and folder, "which plan?", offline (the chooser's row and the sheet), the empty and rate-limited
// lists, and Reconnect: docs/phases/screenshots/phase-4/t15g-<what>-<device>-<scheme>.png. Without
// SCREENSHOTS=1 the tests are skipped (each boots the engine).
import fs from 'node:fs';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { expect, test } from './lib/fixtures';
import { deviceName } from './lib/gantt-rig';
import {
	TOKEN,
	body,
	goButton,
	openSheet,
	pickRepo,
	repoRow,
	seed,
	sheet,
	signIn,
	signInWith,
	tokenField,
	typeFolder,
} from './lib/github-ui';
import { asProjectDevice, fileButton, openChooser } from './lib/plan-chooser';
import { pictureReady } from './lib/settle';
import { control, openPanel, panel } from './lib/sync-rig';
import { READY_TIMEOUT_MS, openApp } from './lib/text-mode';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);
test.skip(!process.env['SCREENSHOTS'], 'pictures only on request');

const file = (what: string, info: TestInfo, scheme: string, device = deviceName(info)): string =>
	path.join(DIR, `t15g-${what}-${device}-${scheme}.png`);

/** The picture of the page as it is, once fonts and animations have settled. */
async function shot(page: Page, what: string, info: TestInfo, scheme: string, device?: string) {
	await pictureReady(page);
	await page.screenshot({ path: file(what, info, scheme, device) });
}

/** On the desktop project, the same state again in a tablet's window (820 x 1180). */
async function tablet(
	page: Page,
	what: string,
	info: TestInfo,
	scheme: string,
	again: () => Promise<void>,
): Promise<void> {
	if (info.project.name !== 'desktop') return;
	await page.setViewportSize({ width: 820, height: 1180 });
	await again();
	await shot(page, what, info, scheme, 'tablet');
	await page.setViewportSize({ width: 1440, height: 900 });
}

for (const scheme of ['light', 'dark'] as const) {
	test.describe(`the GitHub sheet (${scheme})`, () => {
		test.beforeEach(async ({ page, github }, info) => {
			fs.mkdirSync(DIR, { recursive: true });
			await page.emulateMedia({ colorScheme: scheme });
			await asProjectDevice(page, info);
			if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
			seed(github);
		});

		test('sign-in and the steps', async ({ page, github }, info) => {
			await openApp(page, 'ui-basic');
			await openSheet(page, 'open-github');
			await expect(signIn(page)).not.toHaveAttribute('data-screen', 'loading');
			const relay =
				(await signIn(page)
					.getByRole('button', { name: /Sign in with GitHub/ })
					.count()) > 0;
			if (relay) {
				await shot(page, 'signin-choose', info, scheme);
				await signIn(page)
					.getByRole('button', { name: /Sign in with GitHub/ })
					.click();
				await expect(page.getByTestId('device-code')).toBeVisible();
				await shot(page, 'signin-device', info, scheme);
				await signIn(page).getByRole('button', { name: 'Cancel' }).click();
				await signIn(page)
					.getByRole('button', { name: /Use a token instead/ })
					.click();
			}
			await expect(tokenField(page)).toBeVisible();
			await shot(page, 'signin-token', info, scheme);
			await tablet(page, 'signin-token', info, scheme, async () => {
				await expect(tokenField(page)).toBeVisible();
			});

			await signInWith(page);
			await expect(repoRow(page, 'octo/home')).toBeVisible();
			await shot(page, 'repos', info, scheme);
			await tablet(page, 'repos', info, scheme, async () => {
				await expect(repoRow(page, 'octo/home')).toBeVisible();
			});

			await pickRepo(page, 'octo/home');
			await expect(page.locator('[data-folder="many"]')).toBeVisible();
			await page.locator('[data-folder="many"]').click();
			await shot(page, 'place', info, scheme);
			await tablet(page, 'place', info, scheme, async () => {
				await expect(page.locator('[data-folder="many"]')).toBeVisible();
			});

			await goButton(page, 'open').click();
			await expect(page.getByTestId('github-which')).toBeVisible();
			await shot(page, 'plan', info, scheme);
			await tablet(page, 'plan', info, scheme, async () => {
				await expect(page.getByTestId('github-which')).toBeVisible();
			});
			await page.getByTestId('github-which').getByRole('button', { name: 'Back' }).click();

			// A folder with no plan, and a typed folder that cannot be used.
			await typeFolder(page, 'plans/fresh');
			await goButton(page, 'open').click();
			await expect(page.getByTestId('github-problem')).toBeVisible();
			await shot(page, 'no-plan', info, scheme);
			await typeFolder(page, 'a/../b');
			await expect(page.getByRole('alert').filter({ hasText: '“..”' })).toBeVisible();
			await shot(page, 'folder-problem', info, scheme);

			// The empty and rate-limited lists.
			await page.getByRole('button', { name: 'Change' }).click();
			github.tokens.get(TOKEN)!.repos = new Set<string>();
			await page.getByRole('button', { name: 'Refresh' }).click();
			await expect(page.getByTestId('github-repos-empty')).toBeVisible();
			await shot(page, 'no-access', info, scheme);
			github.rateLimited({ endpoint: 'userRepos', times: 1, retryAfter: 3600 });
			await page.getByRole('button', { name: 'Refresh' }).click();
			await expect(page.getByTestId('github-repos-error')).toBeVisible();
			await shot(page, 'rate-limited', info, scheme);
		});

		test('Save to GitHub…', async ({ page }, info) => {
			await openApp(page, 'ui-basic');
			await openSheet(page, 'save-to-github');
			await signInWith(page);
			await pickRepo(page, 'octo/home');
			await typeFolder(page, 'one');
			await expect(page.getByTestId('github-taken')).toBeVisible();
			await shot(page, 'save-taken', info, scheme);
			await typeFolder(page, 'kitchen');
			await shot(page, 'save', info, scheme);
		});

		test('offline', async ({ page, context }, info) => {
			await openApp(page, 'ui-basic');
			await openSheet(page, 'open-github');
			await page.keyboard.press('Escape');
			await expect(sheet(page)).toBeHidden();
			await context.setOffline(true);
			await openChooser(page);
			await expect(fileButton(page, 'open-github')).toHaveAttribute('data-offline', 'true');
			await shot(page, 'offline-chooser', info, scheme);
			await fileButton(page, 'open-github').click();
			await expect(page.getByTestId('github-offline')).toBeVisible();
			await shot(page, 'offline', info, scheme);
			await tablet(page, 'offline', info, scheme, async () => {
				await expect(page.getByTestId('github-offline')).toBeVisible();
			});
			await context.setOffline(false);
		});

		test('Reconnect', async ({ page, github }, info) => {
			await openApp(page, 'ui-basic');
			await openSheet(page, 'open-github');
			await signInWith(page);
			await pickRepo(page, 'octo/home');
			await page.locator('[data-folder="one"]').click();
			await goButton(page, 'open').click();
			await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
			github.expireToken(TOKEN);
			await openPanel(page);
			await panel(page).getByRole('button', { name: 'Sync' }).click();
			await expect(panel(page).getByRole('button', { name: 'Reconnect' })).toBeVisible();
			await shot(page, 'reconnect-panel', info, scheme);
			await panel(page).getByRole('button', { name: 'Reconnect' }).click();
			await expect(sheet(page)).toBeVisible();
			await expect(body(page)).toContainText('GitHub no longer accepts the sign-in of octo');
			await shot(page, 'reconnect', info, scheme);
			await tablet(page, 'reconnect', info, scheme, async () => {
				await expect(sheet(page)).toBeVisible();
			});
		});
	});
}
