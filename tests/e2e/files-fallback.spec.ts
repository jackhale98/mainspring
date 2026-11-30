// SPDX-License-Identifier: GPL-2.0-or-later
// Opening files, importing a folder and exporting (phase-4.md 4, 7.2 "Fallback", 13.2, 18.11; T5, T15),
// on every project: on the iPhone this is the real path, as its browser cannot open a folder in
// place. The real controls are pressed: the plan chip opens the chooser, "Open files…" and "Import
// folder…" open the browser's file chooser (`filechooser` fires from that tap, which is the gesture
// path in Chromium and WebKit), and "Export plan files" is in the chooser and in the Sync panel. Files
// from tests/fixtures/storage open as a plan kept only in this browser; a reload opens it again;
// Export gives the plan back as files: one `.tjp` byte for byte (a BOM and CRLF kept), or a `.zip` of
// every file at its path, after asking about a file that had bytes that are not UTF-8 (a dialog
// naming the file: Cancel writes nothing). A finger exports through the share sheet (stubbed:
// lib/folder-rig.ts), a mouse by a download. A folder import keeps the paths where this browser has
// "Import folder…" (not an iPhone or iPad), else the files themselves are opened.
import { unzipSync } from 'fflate';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { chooserStrings as C } from '../../src/lib/strings-chooser';
import { strings } from '../../src/lib/strings';
import { storageStrings } from '../../src/lib/strings-storage';
import { syncStrings } from '../../src/lib/strings-sync';
import { READY_TIMEOUT_MS, editor, strip } from './lib/text-mode';
import { isTouch } from './lib/gantt-rig';
import {
	fixture,
	fixturePath,
	importFolderVia,
	openFilesVia,
	openWithHooks,
	pressExport,
	sharedFile,
	withShareStub,
} from './lib/folder-rig';
import {
	asProjectDevice,
	closeChooser,
	currentPlan,
	fileButton,
	openChooser,
} from './lib/plan-chooser';

const S = storageStrings.files;

test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);

async function scheduled(page: Page): Promise<void> {
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

/** Whether this browser's chooser has "Import folder…" (a capability: not on an iPhone or iPad). */
async function hasImport(page: Page): Promise<boolean> {
	await openChooser(page);
	const has = (await fileButton(page, 'import-folder').count()) > 0;
	await closeChooser(page);
	return has;
}

/** Exports the open plan: the file's name and bytes, from the share sheet or the download. */
async function exported(
	page: Page,
	info: TestInfo,
	press: () => Promise<void> = () => pressExport(page),
): Promise<{ name: string; bytes: Buffer }> {
	if (isTouch(info)) {
		await press();
		const f = await sharedFile(page);
		return { name: f.name, bytes: Buffer.from(f.bytes) };
	}
	const [download] = await Promise.all([page.waitForEvent('download'), press()]);
	const p = await download.path();
	const fs = await import('node:fs');
	await expect(page.getByText(S.downloaded(download.suggestedFilename()))).toBeVisible();
	return { name: download.suggestedFilename(), bytes: fs.readFileSync(p) };
}

const lossy = (page: Page) => page.getByTestId('lossy-question');

test.beforeEach(async ({ page }, info) => {
	await asProjectDevice(page, info);
	if (isTouch(info)) await withShareStub(page);
});

test('a file with a BOM and CRLF opens as a plan kept here and exports byte for byte', async ({
	page,
}, info) => {
	await openWithHooks(page);
	await openFilesVia(page, [fixturePath('bom-crlf', 'plan.tjp')]);
	await expect(currentPlan(page)).toHaveText('plan');
	await scheduled(page);
	await expect(editor(page)).toContainText('project crlf "CRLF plan"');
	// Kept: a reload opens it again.
	await page.reload();
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(currentPlan(page)).toHaveText('plan');
	await scheduled(page);
	const out = await exported(page, info);
	expect(out.name).toBe('plan.tjp');
	expect([...out.bytes]).toEqual([...fixture('bom-crlf')['plan.tjp']!]);
});

test('several files with one that is not UTF-8 export as a zip, after asking', async ({
	page,
}, info) => {
	await openWithHooks(page);
	await openFilesVia(page, [
		fixturePath('invalid-utf8', 'plan.tjp'),
		fixturePath('invalid-utf8', 'notes.tji'),
	]);
	await expect(currentPlan(page)).toHaveText('plan');
	await scheduled(page);
	// The person is asked first, with the file named; Cancel (the focus) exports nothing.
	const downloads: string[] = [];
	page.on('download', (d) => downloads.push(d.suggestedFilename()));
	await pressExport(page);
	await expect(lossy(page)).toContainText(C.lossy.text(['notes.tji'], 'export'));
	await expect(lossy(page).getByRole('button', { name: C.lossy.cancel })).toBeFocused();
	await lossy(page).getByRole('button', { name: C.lossy.cancel }).click();
	await expect(lossy(page)).toBeHidden();
	expect(downloads).toEqual([]);
	// Agreeing exports it.
	const out = await exported(page, info, async () => {
		await pressExport(page);
		await lossy(page).getByRole('button', { name: C.lossy.export }).click();
	});
	expect(out.name).toBe('plan-plan.zip');
	const zip = unzipSync(new Uint8Array(out.bytes));
	const disk = fixture('invalid-utf8');
	expect(Object.keys(zip).sort()).toEqual(['notes.tji', 'plan.tjp']);
	expect([...zip['plan.tjp']!]).toEqual([...disk['plan.tjp']!]);
	// The byte that was not UTF-8 is a replacement character now, as the question said.
	const notes = disk['notes.tji']!;
	const at = notes.indexOf(0xe9);
	expect([...zip['notes.tji']!]).toEqual([
		...notes.subarray(0, at),
		0xef,
		0xbf,
		0xbd,
		...notes.subarray(at + 1),
	]);
});

test('a folder import keeps the paths of a plan in nested folders', async ({ page }, info) => {
	await openWithHooks(page);
	// Where "Import folder…" exists the folder is picked; else (an iPhone, an iPad) the files are,
	// and keep no folders.
	const folder = await hasImport(page);
	if (folder) await importFolderVia(page, fixturePath('nested'));
	else
		await openFilesVia(page, [
			fixturePath('nested', 'plan.tjp'),
			fixturePath('nested', 'people', 'team.tji'),
			fixturePath('nested', 'work', 'phase1', 'tasks.tji'),
		]);
	await expect(currentPlan(page)).toHaveText(folder ? 'nested' : 'plan');
	await expect(editor(page)).toContainText('project nest "Nested plan"');
	if (!folder) return;
	await scheduled(page);
	const out = await exported(page, info);
	const zip = unzipSync(new Uint8Array(out.bytes));
	const disk = fixture('nested');
	expect(Object.keys(zip).sort()).toEqual(['people/team.tji', 'plan.tjp', 'work/phase1/tasks.tji']);
	for (const p of Object.keys(zip)) expect([...zip[p]!]).toEqual([...disk[p]!]);
});

test('the Sync panel says where the plan lives and exports it too', async ({ page }, info) => {
	await openWithHooks(page);
	await openFilesVia(page, [fixturePath('bom-crlf', 'plan.tjp')]);
	await expect(currentPlan(page)).toHaveText('plan');
	await scheduled(page);
	const open = async () => {
		await page.getByTestId('sync-status').click();
		await expect(page.getByTestId('sync-location')).toHaveText(strings.sync.location.browser);
	};
	await open();
	// Export is always there; Save to folder… only where this browser has folders.
	const files = page.getByTestId('sync-files');
	await expect(files.getByRole('button', { name: syncStrings.exportPlan })).toBeVisible();
	const folders = await page.evaluate(
		() => typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function',
	);
	await expect(files.getByRole('button', { name: syncStrings.saveTo })).toHaveCount(
		folders ? 1 : 0,
	);
	const out = await exported(page, info, () =>
		files.getByRole('button', { name: syncStrings.exportPlan }).click(),
	);
	expect(out.name).toBe('plan.tjp');
	expect([...out.bytes]).toEqual([...fixture('bom-crlf')['plan.tjp']!]);
});
