// SPDX-License-Identifier: GPL-2.0-or-later
// The folder half of the Sync panel (phase-4.md 7.2, 11.1, 18.6, 18.9; T14 part two): Save (the
// button, and Ctrl or Cmd+S) writes the text at once; the panel says how the folder is saved; Check
// the folder takes in what changed on disk, and a change to the same task is a conflict with Resolve
// (T16's view); permission to the folder is asked again with "Allow access to the folder", inside the
// tap. Chromium only (desktop and Pixel 7), through the folder picker's stand-in (lib/folder-rig.ts):
// the iPhone's browser has no folder API, and its panel says where its plan is in sync-status.spec.ts.
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { modKey } from './lib/keys';
import {
	hasFolderApi,
	openFolder,
	openWithHooks,
	pickNext,
	readFolder,
	seedFolder,
	withPicker,
} from './lib/folder-rig';
import { FILES } from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';
import type { SyncHook } from '../../src/lib/sync/sync-hook';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

const FOLDER = 'planfolder';
const control = (page: Page) => page.getByTestId('sync-status');
const panel = (page: Page) => page.getByTestId('sync-panel');
const EFFORT5 = { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' };

async function edit(page: Page, intent: unknown): Promise<string> {
	return page.evaluate(
		(i) => (window as unknown as { __mainspringSync: SyncHook }).__mainspringSync.edit(i as never),
		intent,
	);
}

/** The plan file on disk, as text. */
async function planOnDisk(page: Page): Promise<string> {
	const files = await readFolder(page, FOLDER);
	return new TextDecoder().decode(new Uint8Array(files['plan.tjp']!.bytes));
}

/** Another program writes `text` to `path` in the open folder (a file of the same handle, as an editor would). */
async function writeOnDisk(page: Page, path: string, text: string): Promise<void> {
	await page.evaluate(
		async ({ folder, path, text }) => {
			const root = await navigator.storage.getDirectory();
			let dir = await root.getDirectoryHandle(folder);
			const parts = path.split('/');
			const name = parts.pop() ?? path;
			for (const p of parts) dir = await dir.getDirectoryHandle(p);
			const w = await (await dir.getFileHandle(name)).createWritable();
			await w.write(text);
			await w.close();
		},
		{ folder: FOLDER, path, text },
	);
}

test.beforeEach(async ({ page }) => {
	await withPicker(page);
	await openWithHooks(page, 'ui-basic', 'files,sync');
	test.skip(!(await hasFolderApi(page)), 'This browser has no File System Access API.');
	await page.waitForFunction(() => '__mainspringSync' in window);
	await seedFolder(page, FOLDER, FILES);
	await pickNext(page, FOLDER);
	expect(await openFolder(page)).toBe(true);
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
});

test('Save writes the text at once: the button, and Ctrl or Cmd+S; the panel says how it is saved', async ({
	page,
}) => {
	await control(page).click();
	await expect(panel(page).getByTestId('sync-location')).toContainText(FOLDER);
	await expect(panel(page).getByTestId('sync-saving')).toHaveText(
		'When you press Save (Ctrl or Cmd+S)',
	);
	// Nothing to save yet: no Save button, only a way to look at the folder.
	await expect(panel(page).getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
	await expect(panel(page).getByRole('button', { name: 'Check the folder' })).toBeVisible();
	await page.keyboard.press('Escape');

	expect(await edit(page, EFFORT5)).toBe('applied');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	expect(await planOnDisk(page)).toContain('effort 3d');
	// The panel's Save.
	await control(page).click();
	await panel(page).getByRole('button', { name: 'Save', exact: true }).click();
	await expect(panel(page).getByTestId('sync-note')).toHaveText('Saved to the folder.');
	await expect(control(page)).toHaveAttribute('data-kind', 'saved');
	expect(await planOnDisk(page)).toContain('effort 5d');
	await page.keyboard.press('Escape');

	// The key, from the page.
	expect(await edit(page, { ...EFFORT5, value: '6d' })).toBe('applied');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(control(page)).toHaveAttribute('data-kind', 'saved');
	expect(await planOnDisk(page)).toContain('effort 6d');
	// Never blocked by a check (18.9): a plan with an error saves as it is.
	expect(await edit(page, { type: 'addDepends', task: 'x', target: 't' })).toBe('applied');
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(control(page)).toHaveAttribute('data-kind', 'saved');
});

test('Check the folder takes in a change on disk; a change to the same task is a conflict to resolve', async ({
	page,
}) => {
	// Another program changes the team file; the app changes X's effort: no overlap.
	await writeOnDisk(page, 'people/team.tji', 'resource dev "Developer"\nresource qa "QA"\n');
	expect(await edit(page, EFFORT5)).toBe('applied');
	await control(page).click();
	await panel(page).getByRole('button', { name: 'Check the folder' }).click();
	await expect(panel(page).getByTestId('sync-note')).toHaveText('Got the latest changes.');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await panel(page).getByRole('button', { name: 'Save', exact: true }).click();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved');
	const disk = await planOnDisk(page);
	expect(disk).toContain('effort 5d');
	await page.keyboard.press('Escape');

	// Now both change the same line.
	await writeOnDisk(page, 'plan.tjp', disk.replace('effort 5d', 'effort 9d'));
	expect(await edit(page, { ...EFFORT5, value: '7d' })).toBe('applied');
	await control(page).click();
	await panel(page).getByRole('button', { name: 'Check the folder' }).click();
	await expect(control(page)).toHaveAttribute('data-kind', 'conflict');
	const body = panel(page).getByTestId('sync-panel-body');
	await expect(body).toContainText('The folder has changes to the same tasks as yours.');
	// Save does not write over it; Resolve hands over to the conflict view.
	await expect(panel(page).getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
	await panel(page).getByRole('button', { name: 'Resolve 1 conflict…' }).click();
	await expect(panel(page)).toBeHidden();
	expect(await planOnDisk(page)).toContain('effort 9d');
});

test('the permission to the folder is asked again with one tap', async ({ page }) => {
	await page.evaluate(() => sessionStorage.setItem('folder-permission', 'prompt'));
	expect(await edit(page, EFFORT5)).toBe('applied');
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	// Save finds the permission gone: the panel opens and says so.
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(panel(page)).toBeVisible();
	await expect(control(page)).toHaveAttribute('data-kind', 'needs-access');
	await expect(panel(page).getByTestId('sync-panel-body')).toContainText(
		'Allow access to the folder again to keep saving.',
	);
	await panel(page).getByRole('button', { name: 'Allow access to the folder' }).click();
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await panel(page).getByRole('button', { name: 'Save', exact: true }).click();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved');
	expect(await planOnDisk(page)).toContain('effort 5d');
});
