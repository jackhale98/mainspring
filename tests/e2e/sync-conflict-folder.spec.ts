// SPDX-License-Identifier: GPL-2.0-or-later
// The conflict view of a folder plan (phase-4.md 8.3, 18.9; T16): the same view, saying "changed on disk",
// and the same flow with Save in place of Commit: a file changed on disk and in the app is chosen
// each way (mine, theirs, Edit…) and what Save writes to the folder is exactly that text. Chromium
// only (desktop and Pixel 7), through the folder picker's stand-in (lib/folder-rig.ts); the iPhone's
// browser has no folder API.
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import {
	apply,
	applyToDone,
	choose,
	group,
	openView,
	typeEdit,
	view,
} from './lib/conflict-view-rig';
import {
	hasFolderApi,
	openFolder,
	openWithHooks,
	pickNext,
	readFolder,
	seedFolder,
	withPicker,
} from './lib/folder-rig';
import { FILES, call } from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2 + 90_000);

const FOLDER = 'planfolder';
const control = (page: Page) => page.getByTestId('sync-status');
const panel = (page: Page) => page.getByTestId('sync-panel');
const PLAN = FILES['plan.tjp'];

async function planOnDisk(page: Page): Promise<string> {
	const files = await readFolder(page, FOLDER);
	return new TextDecoder().decode(new Uint8Array(files['plan.tjp']!.bytes));
}

async function writeOnDisk(page: Page, path: string, text: string): Promise<void> {
	await page.evaluate(
		async ({ folder, path, text }) => {
			const root = await navigator.storage.getDirectory();
			const dir = await root.getDirectoryHandle(folder);
			const w = await (await dir.getFileHandle(path)).createWritable();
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
	// Both change X's effort: mine in the app, theirs on disk.
	await writeOnDisk(page, 'plan.tjp', PLAN.replace('effort 3d', 'effort 9d'));
	expect(await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 5d')).toBe(true);
	await control(page).click();
	await panel(page).getByRole('button', { name: 'Check the folder' }).click();
	await expect(control(page)).toHaveAttribute('data-kind', 'conflict');
	await panel(page).getByRole('button', { name: 'Resolve 1 conflict…' }).click();
	await expect(view(page)).toBeVisible();
});

const WAYS: ReadonlyArray<[string, string, string | null]> = [
	['Keep mine', 'effort 5d', null],
	['Take theirs', 'effort 9d', null],
	['Edit…', 'effort 6d', 'effort 6d'],
];

for (const [label, value, typed] of WAYS) {
	test(`${label}: Save writes exactly that to the folder`, async ({ page }) => {
		await expect(view(page).getByTestId('conflict-header')).toContainText(
			'1 conflict with the folder: changed on disk',
		);
		await expect(view(page).getByTestId('conflict-body')).toHaveAttribute('data-place', 'folder');
		await expect(view(page)).toContainText('The folder has changes to the same tasks as yours.');
		const g = group(page, 'X');
		await expect(g.getByTestId('conflict-theirs')).toHaveText('effort 9d');
		await expect(g.getByRole('heading', { level: 5, name: 'The folder' })).toBeVisible();
		await choose(g, label);
		if (typed) await typeEdit(g, typed);
		const done = await applyToDone(page);
		if (label === 'Take theirs') {
			// Theirs is what is on disk: nothing to save, and nothing lost.
			await expect(done).toContainText(
				'It is the same as the folder, so there is nothing to save.',
			);
			await expect(done.getByTestId('conflict-commit')).toHaveCount(0);
			await done.getByTestId('conflict-close').click();
			await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
			expect(await planOnDisk(page)).toBe(PLAN.replace('effort 3d', value));
			return;
		}
		await expect(done).toContainText('The plan schedules. Save it to write it to the folder.');
		// Nothing is written until Save.
		expect(await planOnDisk(page)).toContain('effort 9d');
		await view(page).getByRole('button', { name: 'Save', exact: true }).click();
		await expect(view(page)).toBeHidden();
		await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
		expect(await planOnDisk(page)).toBe(PLAN.replace('effort 3d', value));
	});
}

test('Later leaves the folder and the text alone', async ({ page }) => {
	await choose(group(page, 'X'), 'Take theirs');
	await view(page).getByTestId('conflict-later').click();
	await expect(view(page)).toBeHidden();
	await expect(control(page)).toHaveAttribute('data-kind', 'conflict');
	expect(await planOnDisk(page)).toBe(PLAN.replace('effort 3d', 'effort 9d'));
	expect((await call(page, 'texts'))['plan.tjp']).toContain('effort 5d');
	await openView(page);
	await expect(group(page, 'X').getByRole('radio', { name: 'Take theirs' })).toBeChecked();
	await expect(apply(page)).not.toHaveAttribute('aria-disabled', 'true');
});

test('a merge that does not schedule says so, lists the errors, and Save still writes it (18.9)', async ({
	page,
}) => {
	const g = group(page, 'X');
	await choose(g, 'Edit…');
	await typeEdit(g, 'effort 6d\n  depends !nope');
	const done = await applyToDone(page);
	await expect(done.getByTestId('conflict-done-heading')).toHaveText('The merge is applied');
	// Never "The plan schedules" when it does not.
	await expect(done).not.toContainText('The plan schedules');
	await expect(done.getByTestId('conflict-done-text')).toContainText(
		'The merged plan has 1 error.',
	);
	await expect(done.getByTestId('review-errors')).toBeVisible();
	await expect(done.getByRole('button', { name: 'Show in text' })).toBeVisible();
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await view(page).getByRole('button', { name: 'Save', exact: true }).click();
	await expect(view(page)).toBeHidden();
	await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 30_000 });
	expect(await planOnDisk(page)).toContain('depends !nope');
});

test('a Save that finds the folder changed again goes back to choosing, with the new conflict', async ({
	page,
}) => {
	await choose(group(page, 'X'), 'Keep mine');
	await applyToDone(page);
	// Another program writes the same line again before Save.
	await writeOnDisk(page, 'plan.tjp', PLAN.replace('effort 3d', 'effort 11d'));
	await view(page).getByRole('button', { name: 'Save', exact: true }).click();
	await expect(view(page).getByTestId('conflict-note')).toHaveAttribute('data-kind', 'again');
	await expect(view(page).getByTestId('conflict-group')).toHaveCount(1);
	await expect(group(page, 'X').getByTestId('conflict-theirs')).toHaveText('effort 11d');
	expect(await planOnDisk(page)).toBe(PLAN.replace('effort 3d', 'effort 11d'));
	await expect(control(page)).toHaveAttribute('data-kind', 'conflict');
});
