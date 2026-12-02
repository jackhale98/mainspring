// SPDX-License-Identifier: GPL-2.0-or-later
// Settings, the install hint with the iOS steps, and the folder auto-save setting (phase-4.md 9.1, 9.2,
// 9.4, 11.1, 18.6, 18.21, 28, 29; T17), on desktop, Pixel 7 and iPhone 14:
// - Settings opens from the Sync panel's Settings… and from the app's details, is the shared bottom
//   sheet, closes with Escape, and has Storage (persistence, usage over quota, where plans live),
//   Updates and GitHub, and Offline only where a service worker runs (its words: sw specs);
// - Install: "Install app" only while the browser keeps its prompt (a stand-in: the real prompt cannot
//   be driven headless), called inside the click, in Settings and in the app's details; the Add to Home
//   Screen steps on an iPhone; nothing once the prompt is spent;
// - the one install hint: never on a first visit, after a plan was kept on an earlier visit it offers
//   Install app (or the steps on an iPhone), and Not now, Install or Show the steps end it for good;
// - "Save to the folder automatically" (Chromium: it needs a folder): off by default, on it writes a
//   moment after a change, and the Sync panel says so;
// - the GitHub accounts of this device, with Sign out;
// - axe finds nothing, in light and dark.
// Over 400 lines: one spec for one sheet whose sections share the rig and a page per project; split, the
// shards would boot the app once more per file for the same checks.
import type { Page } from '@playwright/test';
import { expect, test } from './lib/fixtures';
import {
	hasFolderApi,
	openFolder,
	openWithHooks,
	pickNext,
	readFolder,
	seedFolder,
	withPicker,
} from './lib/folder-rig';
import { openSheet, seed as seedGitHub, signInWith } from './lib/github-ui';
import { asApple } from './lib/plan-chooser';
import {
	axeClean,
	closeSettings,
	frames,
	hint,
	installLog,
	keepPlan,
	offerInstall,
	openSettingsFromDetails,
	openSettingsFromPanel,
	settings,
	stubInstallPrompt,
} from './lib/settings-rig';
import { FILES, closePanel, control, openPanel, panel } from './lib/sync-rig';
import { READY_TIMEOUT_MS, openApp } from './lib/text-mode';
import type { SyncHook } from '../../src/lib/sync/sync-hook';
import { settingsStrings as S } from '../../src/lib/strings-settings';
import { installHintStrings as H } from '../../src/lib/strings-install-hint';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

const SAMPLE = 'ui-basic';
const section = (page: Page, id: string) => settings(page).getByTestId(`settings-section-${id}`);

// Every project, the iPhone's WebKit too, is a browser with an install prompt here (the stand-in):
// the iOS steps are tested where the page says it is an iPhone (`asApple`), as the chooser's specs do.
test.beforeEach(async ({ page }) => {
	await stubInstallPrompt(page);
});

test.describe('opening and closing', () => {
	test('from the Sync panel and from the app’s details; Escape closes; the sections', async ({
		page,
	}) => {
		await openApp(page, SAMPLE);
		await openSettingsFromPanel(page);
		await expect(settings(page)).toContainText(S.title);
		for (const id of ['storage', 'updates', 'github'])
			await expect(section(page, id)).toBeVisible();
		await closeSettings(page);

		await openSettingsFromDetails(page);
		await expect(section(page, 'storage')).toBeVisible();
		await closeSettings(page);
	});

	test('the close button closes it, and the focus is not lost', async ({ page }) => {
		await openApp(page, SAMPLE);
		await openSettingsFromDetails(page);
		await settings(page).getByRole('button', { name: 'Close', exact: true }).click();
		await expect(settings(page)).toBeHidden();
		const where = await page.evaluate(() => document.activeElement?.tagName ?? '');
		expect(where).not.toBe('BODY');
	});
});

test.describe('Storage and Updates', () => {
	test('says whether the browser keeps the storage and how much of its room is used', async ({
		page,
	}) => {
		await openApp(page, SAMPLE);
		await openSettingsFromPanel(page);
		const persisted = section(page, 'storage').getByTestId('settings-persisted');
		await expect(persisted).toHaveAttribute('data-state', /yes|no|unknown/);
		await expect(persisted).toHaveText(/Persistent|Not persistent|Not known/);
		const usage = section(page, 'storage').getByTestId('settings-usage');
		await expect(usage).toHaveAttribute('data-state', /known|unknown/);
		await expect(usage).toHaveText(/\d.* of \d|cannot say/);
		// What is kept where.
		await expect(section(page, 'storage')).toContainText('kept in this browser');
	});

	test('the version, Check for updates and Reload are there', async ({ page }) => {
		await openApp(page, SAMPLE);
		await openSettingsFromPanel(page);
		const updates = section(page, 'updates');
		await expect(updates.getByTestId('settings-version')).not.toBeEmpty();
		await expect(updates.getByRole('button', { name: 'Check for updates' })).toBeVisible();
		await expect(updates.getByRole('button', { name: 'Reload', exact: true })).toBeVisible();
		await updates.getByRole('button', { name: 'Check for updates' }).click();
		await expect(updates.getByTestId('settings-update-state')).not.toHaveText('Checking…');
	});
});

test.describe('Install (9.2)', () => {
	test('"Install app" is there only while the browser keeps its prompt, and calls it inside the click', async ({
		page,
	}) => {
		await openApp(page, SAMPLE);
		await openSettingsFromPanel(page);
		await expect(section(page, 'install')).toHaveCount(0);
		await closeSettings(page);

		await offerInstall(page);
		await openSettingsFromPanel(page);
		const install = section(page, 'install').getByRole('button', { name: 'Install app' });
		await expect(install).toBeVisible();
		await install.click();
		await expect.poll(async () => (await installLog(page)).prompts).toBe(1);
		const log = await installLog(page);
		expect(log.inClick).toEqual([true]);
		// Chromium's transient activation, where the browser has the API.
		expect(log.active[0] === null || log.active[0] === true).toBe(true);
		// The prompt is spent: the section goes, and nothing is offered again until the browser gives a new one.
		await expect(section(page, 'install')).toHaveCount(0);
	});

	test('a dismissed prompt is said once', async ({ page }) => {
		await openApp(page, SAMPLE);
		await offerInstall(page, 'dismissed');
		await openSettingsFromPanel(page);
		await section(page, 'install').getByRole('button', { name: 'Install app' }).click();
		await expect(section(page, 'install').getByTestId('settings-install-note')).toHaveText(
			S.install.dismissed,
		);
		await closeSettings(page);
		await openSettingsFromPanel(page);
		await expect(section(page, 'install')).toHaveCount(0);
	});

	test('the app’s details offer Install app too, and call the prompt in the tap', async ({
		page,
	}) => {
		await openApp(page, SAMPLE);
		const open = async () => {
			const desktop = page.getByTestId('engine-info');
			await ((await desktop.isVisible()) ? desktop : page.getByTestId('status-button')).click();
			await expect(page.getByTestId('engine-info-details')).toBeVisible();
		};
		await open();
		await expect(page.getByTestId('app-install')).toHaveCount(0);
		await page.keyboard.press('Escape');
		await offerInstall(page);
		await open();
		await page.getByTestId('app-install').click();
		await expect.poll(async () => (await installLog(page)).prompts).toBe(1);
		expect((await installLog(page)).inClick).toEqual([true]);
		await expect(page.getByTestId('engine-info-details')).toBeHidden();
	});

	test('the Add to Home Screen steps show on an iPhone, and no Install button', async ({
		page,
	}) => {
		await asApple(page, 'iphone');
		await openApp(page, SAMPLE);
		await openSettingsFromPanel(page);
		const steps = section(page, 'install').getByTestId('settings-ios-steps');
		await expect(steps).toBeVisible();
		await expect(steps.getByRole('listitem')).toHaveCount(S.install.iosSteps.length);
		await expect(steps).toContainText('Add to Home Screen');
		await expect(section(page, 'install').getByRole('button', { name: 'Install app' })).toHaveCount(
			0,
		);
	});
});

test.describe('the install hint (18.21)', () => {
	test('never on a first visit; after a plan was kept on an earlier visit, it offers Install app once', async ({
		page,
	}) => {
		await openApp(page, SAMPLE);
		await keepPlan(page);
		await offerInstall(page);
		// Saved, the prompt kept, and still a first visit: nothing is said.
		await frames(page);
		await expect(hint(page)).toHaveCount(0);

		// A visit after plans were kept.
		await page.reload();
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await expect(hint(page)).toHaveCount(0);
		await offerInstall(page);
		await expect(hint(page)).toBeVisible();
		await expect(hint(page)).toHaveAttribute('data-mode', 'button');
		await expect(hint(page)).toContainText(H.text.button);
		await page.getByTestId('install-hint-install').click();
		await expect.poll(async () => (await installLog(page)).prompts).toBe(1);
		expect((await installLog(page)).inClick).toEqual([true]);
		await expect(hint(page)).toHaveCount(0);

		// One hint: it does not come back.
		await page.reload();
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await offerInstall(page);
		await frames(page);
		await expect(hint(page)).toHaveCount(0);
	});

	test('Not now ends it for good', async ({ page }) => {
		await openApp(page, SAMPLE);
		await keepPlan(page);
		await page.reload();
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await offerInstall(page);
		await expect(hint(page)).toBeVisible();
		await page.getByTestId('install-hint-dismiss').click();
		await expect(hint(page)).toHaveCount(0);
		await page.reload();
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await offerInstall(page);
		await frames(page);
		await expect(hint(page)).toHaveCount(0);
	});

	test('on an iPhone it says to add it to the Home Screen, and Show the steps opens Settings', async ({
		page,
	}) => {
		await asApple(page, 'iphone');
		await openApp(page, SAMPLE);
		await keepPlan(page);
		await page.reload();
		await expect(hint(page)).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await expect(hint(page)).toHaveAttribute('data-mode', 'ios');
		await expect(hint(page)).toContainText(H.text.ios);
		await page.getByTestId('install-hint-steps').click();
		await expect(settings(page)).toBeVisible();
		await expect(section(page, 'install').getByTestId('settings-ios-steps')).toBeVisible();
		await expect(hint(page)).toHaveCount(0);
	});

	test('where the browser offers no way to install, nothing is said', async ({ page }) => {
		await openApp(page, SAMPLE);
		await keepPlan(page);
		await page.reload();
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await frames(page);
		await expect(hint(page)).toHaveCount(0);
	});
});

test.describe('the GitHub accounts of this device', () => {
	test('lists the signed-in account, and Sign out takes it off the device', async ({
		page,
		github,
	}) => {
		seedGitHub(github);
		await openApp(page, SAMPLE);
		await openSettingsFromPanel(page);
		await expect(section(page, 'github').getByTestId('settings-no-account')).toBeVisible();
		await closeSettings(page);

		await openSheet(page, 'open-github');
		await signInWith(page);
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('github-sheet')).toBeHidden();

		await openSettingsFromPanel(page);
		const row = section(page, 'github').locator('[data-account="octo"]');
		await expect(row).toContainText('Token');
		await expect(row).toContainText('Kept on this device');
		await row.getByRole('button', { name: 'Sign out octo' }).click();
		await expect(section(page, 'github').getByTestId('settings-no-account')).toBeVisible();
		await expect(section(page, 'github').getByTestId('settings-signed-out')).toBeVisible();

		// Gone from the device, also for the sign-in sheet.
		await page.reload();
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await openSettingsFromPanel(page);
		await expect(section(page, 'github').getByTestId('settings-no-account')).toBeVisible();
	});
});

test.describe('Save to the folder automatically (18.6)', () => {
	const FOLDER = 'planfolder';
	const EFFORT = (value: string) => ({ type: 'setAttr', task: 'x', attr: 'effort', value });
	const edit = (page: Page, intent: unknown) =>
		page.evaluate(
			(i) =>
				(window as unknown as { __mainspringSync: SyncHook }).__mainspringSync.edit(i as never),
			intent,
		);
	const plan = async (page: Page) =>
		new TextDecoder().decode(new Uint8Array((await readFolder(page, FOLDER))['plan.tjp']!.bytes));

	test('is only there where folders exist; off by default; on, a change is written a moment later', async ({
		page,
	}) => {
		await withPicker(page);
		await openWithHooks(page, SAMPLE, 'files,sync');
		const folders = await hasFolderApi(page);
		await openSettingsFromPanel(page);
		await expect(section(page, 'folder')).toHaveCount(folders ? 1 : 0);
		await closeSettings(page);
		test.skip(!folders, 'This browser has no File System Access API.');

		await page.waitForFunction(() => '__mainspringSync' in window);
		await seedFolder(page, FOLDER, FILES);
		await pickNext(page, FOLDER);
		expect(await openFolder(page)).toBe(true);
		await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });

		await openPanel(page);
		await expect(panel(page).getByTestId('sync-saving')).toHaveText(
			'When you press Save (Ctrl or Cmd+S)',
		);
		await closePanel(page);

		// Off: a change waits for Save.
		expect(await edit(page, EFFORT('5d'))).toBe('applied');
		await expect(control(page)).toHaveAttribute('data-kind', 'changes');

		await openSettingsFromPanel(page);
		const box = section(page, 'folder').getByRole('checkbox', { name: S.folder.autoSave });
		await expect(box).not.toBeChecked();
		// Turned on with a change waiting: it is saved without pressing Save.
		await box.check();
		await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 20_000 });
		expect(await plan(page)).toContain('effort 5d');
		await closeSettings(page);
		await openPanel(page);
		await expect(panel(page).getByTestId('sync-saving')).toHaveText(
			'Automatically, a moment after each change',
		);
		await closePanel(page);

		// And the next change too.
		expect(await edit(page, EFFORT('6d'))).toBe('applied');
		await expect(control(page)).toHaveAttribute('data-kind', 'changes');
		await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 20_000 });
		expect(await plan(page)).toContain('effort 6d');

		// Off again: a change waits.
		await openSettingsFromPanel(page);
		await section(page, 'folder').getByRole('checkbox', { name: S.folder.autoSave }).uncheck();
		await closeSettings(page);
		expect(await edit(page, EFFORT('7d'))).toBe('applied');
		await expect(control(page)).toHaveAttribute('data-kind', 'changes');
		// Longer than the moment it waits for (2 s), in the page's own time: still nothing written.
		const from = await page.evaluate(() => performance.now());
		await page.waitForFunction((t) => performance.now() - t > 2_600, from, { polling: 'raf' });
		await expect(control(page)).toHaveAttribute('data-kind', 'changes');
		expect(await plan(page)).toContain('effort 6d');
	});
});

test.describe('accessibility (WCAG 2.2 AA), light and dark', () => {
	for (const scheme of ['light', 'dark'] as const) {
		test(`Settings and the hint (${scheme})`, async ({ page }, info) => {
			await page.emulateMedia({ colorScheme: scheme });
			await openApp(page, SAMPLE);
			await offerInstall(page);
			await openSettingsFromPanel(page);
			await expect(section(page, 'install')).toBeVisible();
			await axeClean(page, `Settings with Install app (${scheme}, ${info.project.name})`);
			await closeSettings(page);

			// The steps, as an iPhone shows them.
			await keepPlan(page);
			await page.reload();
			await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
				timeout: READY_TIMEOUT_MS,
			});
			await offerInstall(page);
			await expect(hint(page)).toBeVisible();
			await axeClean(page, `the install hint (${scheme}, ${info.project.name})`);
		});
	}

	test('Settings with the iOS steps and an account listed (dark)', async ({ page, github }) => {
		seedGitHub(github);
		await page.emulateMedia({ colorScheme: 'dark' });
		await asApple(page, 'iphone');
		await openApp(page, SAMPLE);
		await openSheet(page, 'open-github');
		await signInWith(page);
		await page.keyboard.press('Escape');
		await openSettingsFromDetails(page);
		await expect(section(page, 'install').getByTestId('settings-ios-steps')).toBeVisible();
		await expect(section(page, 'github').locator('[data-account="octo"]')).toBeVisible();
		await axeClean(page, 'Settings with the iOS steps (dark)');
	});
});
