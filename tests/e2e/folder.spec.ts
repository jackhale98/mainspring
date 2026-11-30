// SPDX-License-Identifier: GPL-2.0-or-later
// Folder plans (phase-4.md 4, 7.2, 13.2, 13.4, 18.22; T5, T15), on small plans from
// tests/fixtures/storage, through the real controls of the plan chooser (T15): "Open folder…" and
// "Save to folder…" are pressed, and the hook (`?hooks=files`) only seeds. Where the browser has the
// File System Access API (Chromium: desktop and Pixel 7), `showDirectoryPicker` is replaced by a
// stand-in that returns a folder of the origin-private file system, a real handle (lib/folder-rig.ts):
// a folder opens as a plan kept here with the folder as its location, nothing is written to it, and a
// reload opens it again; a folder of several plans asks which (a dialog), and opening it again opens
// the one chosen; Save to… writes every file once, byte for byte, and refuses a folder that holds plan
// files; with a file that had bytes that are not UTF-8 it asks first (a dialog naming it) and writes
// nothing on Cancel; and on /dev/folder the provider itself, on a real handle, writes only what it
// is given, keeps a BOM, CRLF and invalid bytes, refuses to write over a change on disk (`moved`),
// tells a touch from a change (19.14), keeps its handles across a reload, and asks for the
// permission again ("Reconnect").
// Without the API (the iPhone's browser, and Chromium with the picker taken away) the chooser has no
// "Open folder…" or "Save to folder…", opening a folder through the hook says that the browser cannot,
// and the fallback works: open files, export, and the location line says "Only in this browser"
// (13.4). That test runs on every project; the others need the API, which is a capability, not a
// project.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { strings } from '../../src/lib/strings';
import { chooserStrings as C } from '../../src/lib/strings-chooser';
import { storageStrings } from '../../src/lib/strings-storage';
import { READY_TIMEOUT_MS, editor, strip } from './lib/text-mode';
import { isIphone, isTouch } from './lib/gantt-rig';
import {
	bytesOf,
	fixture,
	fixturePath,
	hasFolderApi,
	openFilesVia,
	openFolder,
	openWithHooks,
	pickNext,
	pressExport,
	readFolder,
	seedFolder,
	sharedFile,
	withPicker,
	withShareStub,
	withoutFolderApi,
} from './lib/folder-rig';
import {
	asProjectDevice,
	choosePlan,
	closeChooser,
	currentPlan,
	fileButton,
	openChooser,
	pressFileButton,
} from './lib/plan-chooser';

const S = storageStrings.files;

test.setTimeout(READY_TIMEOUT_MS * 2 + 60_000);

/** The plan's files as the file switcher lists them (tabs, or a select on a narrow layout). */
async function fileList(page: Page): Promise<string[]> {
	const tabs = page.getByRole('tablist', { name: strings.editor.files });
	if (await tabs.isVisible()) return tabs.getByRole('tab').allInnerTexts();
	return page.getByLabel(strings.editor.file).locator('option').allInnerTexts();
}

async function scheduled(page: Page): Promise<void> {
	await expect(strip(page)).toContainText('Scheduled', { timeout: READY_TIMEOUT_MS });
}

/** Exports the open plan: the file's name and bytes, from the share sheet or the download. */
async function exported(page: Page, info: TestInfo): Promise<{ name: string; bytes: number[] }> {
	if (isTouch(info)) {
		await pressExport(page);
		return sharedFile(page);
	}
	const [download] = await Promise.all([page.waitForEvent('download'), pressExport(page)]);
	const fs = await import('node:fs');
	return { name: download.suggestedFilename(), bytes: [...fs.readFileSync(await download.path())] };
}

const lossy = (page: Page) => page.getByTestId('lossy-question');

test.describe('without the File System Access API', () => {
	test('has no folder buttons, says a folder cannot be opened here; open files and export work', async ({
		page,
	}, info) => {
		// The iPhone's browser has no picker; on Chromium it is taken away, so the same branch runs.
		await withoutFolderApi(page);
		// The iPhone project is an iPhone for the capability check (WebKit keeps the host's platform).
		await asProjectDevice(page, info);
		if (isTouch(info)) await withShareStub(page);
		await openWithHooks(page);
		expect(await hasFolderApi(page)).toBe(false);
		// The chooser offers what this browser can do: files and export, no folder in place.
		await openChooser(page);
		await expect(fileButton(page, 'open-folder')).toHaveCount(0);
		await expect(fileButton(page, 'save-to')).toHaveCount(0);
		await expect(fileButton(page, 'open-files')).toBeVisible();
		await expect(fileButton(page, 'export')).toBeVisible();
		// An iPhone has no folder import either (nothing to pick), the others do.
		await expect(fileButton(page, 'import-folder')).toHaveCount(isIphone(info) ? 0 : 1);
		await closeChooser(page);
		// The app itself still answers if something calls it (the hook): it says so.
		expect(await openFolder(page)).toBe(false);
		await expect(page.getByText(S.unsupported).first()).toBeVisible();
		await openFilesVia(page, [fixturePath('bom-crlf', 'plan.tjp')]);
		await expect(currentPlan(page)).toHaveText('plan');
		await scheduled(page);
		// The location line says what is true: only in this browser.
		await page.getByTestId('sync-status').click();
		await expect(page.getByTestId('sync-location')).toHaveText(strings.sync.location.browser);
		await page.keyboard.press('Escape');
		const out = await exported(page, info);
		expect(out.name).toBe('plan.tjp');
		expect(out.bytes).toEqual([...fixture('bom-crlf')['plan.tjp']!]);
	});
});

test.describe('with the File System Access API', () => {
	test.beforeEach(async ({ page }) => {
		await withPicker(page);
		await page.goto('/dev/folder');
		test.skip(
			!(await hasFolderApi(page)),
			'This browser has no File System Access API: the test without it covers this browser.',
		);
	});

	test('opens a folder as a plan kept with it, writes nothing there, and reopens after a reload', async ({
		page,
	}) => {
		await openWithHooks(page);
		await seedFolder(page, 'nested', fixture('nested'));
		const before = await readFolder(page, 'nested');
		await pickNext(page, 'nested');
		await pressFileButton(page, 'open-folder');
		await expect(currentPlan(page)).toHaveText('nested');
		await scheduled(page);
		expect((await fileList(page)).sort()).toEqual([
			'people/team.tji',
			'plan.tjp',
			'work/phase1/tasks.tji',
		]);
		await expect(editor(page)).toContainText('project nest "Nested plan"');
		// Where it lives is said: a folder on this computer.
		await page.getByTestId('sync-status').click();
		await expect(page.getByTestId('sync-location')).toHaveText(
			strings.sync.location.folder('nested'),
		);
		await page.keyboard.press('Escape');
		// Nothing was written: the same bytes and times on disk.
		expect(await readFolder(page, 'nested')).toEqual(before);

		await page.reload();
		await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
			timeout: READY_TIMEOUT_MS,
		});
		await expect(currentPlan(page)).toHaveText('nested');
		await scheduled(page);
		await expect(editor(page)).toContainText('project nest "Nested plan"');
		expect(await readFolder(page, 'nested')).toEqual(before);
		// The chooser lists it under "Your plans" with the folder it lives in.
		await openChooser(page);
		await expect(
			page.getByTestId('plan-chooser').locator('[data-plan^="ws:"]').filter({ hasText: 'nested' }),
		).toContainText(C.where.folder('nested'));
	});

	test('asks which plan in a folder of several, and opens the same folder as it was kept', async ({
		page,
	}) => {
		await openWithHooks(page);
		await seedFolder(page, 'several', fixture('several'));
		await pickNext(page, 'several');
		await pressFileButton(page, 'open-folder');
		const ask = page.getByTestId('plan-question');
		await expect(ask).toContainText(C.which.text('several', 2));
		await expect(ask.getByRole('button')).toHaveText(['alpha.tjp', 'beta.tjp', 'Cancel']);
		await expect(ask.getByRole('button', { name: 'alpha.tjp' })).toBeFocused();
		const axe = await new AxeBuilder({ page })
			.include('[data-testid="plan-question"]')
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(axe.violations).toEqual([]);
		await ask.getByRole('button', { name: 'beta.tjp' }).click();
		await expect(currentPlan(page)).toHaveText('several: beta.tjp');
		await expect(editor(page)).toContainText('project beta');

		await choosePlan(page, strings.samples['ui-people']);
		await expect(currentPlan(page)).toHaveText(strings.samples['ui-people']);

		// The same folder again: the plan chosen there opens, with no question.
		await pressFileButton(page, 'open-folder');
		await expect(currentPlan(page)).toHaveText('several: beta.tjp');
		await expect(ask).toHaveCount(0);
		await expect(editor(page)).toContainText('project beta');
	});

	test('Cancel on the which-plan question opens nothing, and Escape is Cancel', async ({
		page,
	}) => {
		await openWithHooks(page);
		await seedFolder(page, 'several', fixture('several'));
		await pickNext(page, 'several');
		const was = await currentPlan(page).innerText();
		await pressFileButton(page, 'open-folder');
		const ask = page.getByTestId('plan-question');
		await expect(ask).toBeVisible();
		await ask.getByRole('button', { name: C.which.cancel }).click();
		await expect(ask).toBeHidden();
		await expect(currentPlan(page)).toHaveText(was);
		await pressFileButton(page, 'open-folder');
		await expect(ask).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(ask).toBeHidden();
		await expect(currentPlan(page)).toHaveText(was);
	});

	test('Save to… writes every file once, byte for byte, and refuses a folder holding plan files', async ({
		page,
	}) => {
		await openWithHooks(page);
		const sample = fixture('../ui/basic');
		await seedFolder(page, 'dest', {});
		await pickNext(page, 'dest');
		await pressFileButton(page, 'save-to');
		await expect(page.getByText(S.savedTo('dest')).first()).toBeVisible();
		await expect(currentPlan(page)).toHaveText('dest');
		expect(bytesOf(await readFolder(page, 'dest'))).toEqual(
			Object.fromEntries(Object.entries(sample).map(([p, b]) => [p, [...b]])),
		);
		const written = await readFolder(page, 'dest');

		// Another plan to the same folder: it holds plan files now, so nothing is written there.
		await choosePlan(page, strings.samples['ui-people']);
		await expect(currentPlan(page)).toHaveText(strings.samples['ui-people']);
		await pressFileButton(page, 'save-to');
		await expect(
			page.getByText(S.planThere(['lib/build.tji', 'lib/people.tji', 'plan.tjp'])).first(),
		).toBeVisible();
		expect(await readFolder(page, 'dest')).toEqual(written);
		await expect(currentPlan(page)).toHaveText(strings.samples['ui-people']);
	});

	test('Save to… asks before writing a file that had bytes that are not UTF-8; Cancel writes nothing', async ({
		page,
	}) => {
		await openWithHooks(page);
		await openFilesVia(page, [
			fixturePath('invalid-utf8', 'plan.tjp'),
			fixturePath('invalid-utf8', 'notes.tji'),
		]);
		await expect(currentPlan(page)).toHaveText('plan');
		await scheduled(page);
		await seedFolder(page, 'dest', {});
		await pickNext(page, 'dest');
		await pressFileButton(page, 'save-to');
		await expect(lossy(page)).toContainText(C.lossy.text(['notes.tji'], 'save'));
		await expect(lossy(page).getByRole('button', { name: C.lossy.cancel })).toBeFocused();
		await lossy(page).getByRole('button', { name: C.lossy.cancel }).click();
		await expect(lossy(page)).toBeHidden();
		expect(await readFolder(page, 'dest')).toEqual({});
		await expect(currentPlan(page)).toHaveText('plan');

		await pressFileButton(page, 'save-to');
		await lossy(page).getByRole('button', { name: C.lossy.save }).click();
		await expect(page.getByText(S.savedTo('dest')).first()).toBeVisible();
		await expect(currentPlan(page)).toHaveText('dest');
		const disk = fixture('invalid-utf8');
		const out = await readFolder(page, 'dest');
		expect(Object.keys(out).sort()).toEqual(['notes.tji', 'plan.tjp']);
		expect(out['plan.tjp']!.bytes).toEqual([...disk['plan.tjp']!]);
		// The byte that was not UTF-8 is a replacement character now, as the question said.
		const notes = disk['notes.tji']!;
		const at = notes.indexOf(0xe9);
		expect(out['notes.tji']!.bytes).toEqual([
			...notes.subarray(0, at),
			0xef,
			0xbf,
			0xbd,
			...notes.subarray(at + 1),
		]);
	});
});

test.describe('the folder provider on a real handle (/dev/folder)', () => {
	test.beforeEach(async ({ page }) => {
		await withPicker(page);
		await page.goto('/dev/folder');
		await expect(page.getByTestId('state')).toHaveText('ready');
		test.skip(
			!(await hasFolderApi(page)),
			'This browser has no File System Access API: the test without it covers this browser.',
		);
	});

	test('writes only what it is given, refuses a change on disk, tells a touch from a change, keeps its handles', async ({
		page,
	}) => {
		const files = { ...fixture('bom-crlf'), ...fixture('invalid-utf8') };
		// Two plans' files in one folder: plan.tjp from bom-crlf is replaced by invalid-utf8's.
		await seedFolder(page, 'real', { ...files, 'crlf/plan.tjp': fixture('bom-crlf')['plan.tjp']! });
		await pickNext(page, 'real');
		const disk0 = await readFolder(page, 'real');
		const r = await page.evaluate(async () => {
			type Folder = typeof import('../../src/lib/storage/folder') &
				typeof import('../../src/lib/storage/codec') &
				typeof import('../../src/lib/storage/folder-changes');
			const f = (window as unknown as { __folder: Folder }).__folder;
			const p = f.createFolderProvider();
			const loc = await p.pick();
			if (!loc) throw new Error('no folder');
			sessionStorage.setItem('loc', JSON.stringify(loc));
			const read = await p.read(loc);
			const base = f.decodeSnapshot(read);
			const head0 = await p.head(loc);
			// Only the entry changes; the lossy file and the CRLF file are not named.
			const text = `${base.files.get('plan.tjp')}# changed\n`;
			const w = await p.write(loc, {
				base: read.revision,
				files: new Map([['plan.tjp', f.encodePlanFile(text)]]),
				message: null,
			});
			const after = w.status === 'written' ? w.revision : '';
			return {
				paths: [...read.files.keys()],
				lossy: [...base.lossy],
				sameHead: head0 === read.revision,
				written: w.status,
				headAfter: (await p.head(loc)) === after,
				access: await p.access(loc),
			};
		});
		expect(r).toEqual({
			paths: ['crlf/plan.tjp', 'notes.tji', 'plan.tjp'],
			lossy: ['notes.tji'],
			sameHead: true,
			written: 'written',
			headAfter: true,
			access: 'granted',
		});
		const disk1 = await readFolder(page, 'real');
		// The unchanged files keep their bytes and times; the entry is the edited text exactly.
		expect(disk1['notes.tji']).toEqual(disk0['notes.tji']);
		expect(disk1['crlf/plan.tjp']).toEqual(disk0['crlf/plan.tjp']);
		expect(Buffer.from(disk1['plan.tjp']!.bytes).toString('utf8')).toBe(
			`${files['plan.tjp']!.toString('utf8')}# changed\n`,
		);

		// After a reload the handle comes back from IndexedDB; the permission asks again (Reconnect).
		await page.evaluate(() => sessionStorage.setItem('folder-permission', 'prompt'));
		await page.reload();
		await expect(page.getByTestId('state')).toHaveText('ready');
		const r2 = await page.evaluate(async () => {
			type Folder = typeof import('../../src/lib/storage/folder') &
				typeof import('../../src/lib/storage/codec') &
				typeof import('../../src/lib/storage/folder-changes');
			const f = (window as unknown as { __folder: Folder }).__folder;
			const p = f.createFolderProvider();
			const loc = JSON.parse(sessionStorage.getItem('loc') ?? '{}');
			const before = await p.access(loc);
			const asked = await p.requestAccess(loc);
			return { before, asked, ok: typeof loc.handle === 'string' };
		});
		expect(r2).toEqual({ before: 'prompt', asked: 'granted', ok: true });
		const r3 = await page.evaluate(async () => {
			type Folder = typeof import('../../src/lib/storage/folder') &
				typeof import('../../src/lib/storage/codec') &
				typeof import('../../src/lib/storage/folder-changes');
			const f = (window as unknown as { __folder: Folder }).__folder;
			const p = f.createFolderProvider();
			const loc = JSON.parse(sessionStorage.getItem('loc') ?? '{}');
			const read = await p.read(loc);
			const base = { ...f.decodeSnapshot(read) };
			// A touch: every file written again with the same bytes.
			const root = await navigator.storage.getDirectory();
			const dir = await root.getDirectoryHandle('real');
			const rewrite = async (name: string, bytes: Uint8Array): Promise<void> => {
				const w = await (await dir.getFileHandle(name)).createWritable();
				await w.write(bytes as Uint8Array<ArrayBuffer>);
				await w.close();
			};
			const time = async (name: string): Promise<number> =>
				(await (await dir.getFileHandle(name)).getFile()).lastModified;
			// Another program saves a file with no change: the same bytes, until its time moves.
			const was = await time('notes.tji');
			while ((await time('notes.tji')) === was)
				await rewrite('notes.tji', read.files.get('notes.tji')!);
			const touched = await f.folderChange(p, loc, base);
			// A write on the old base is refused: the stamps moved, nothing is written.
			const refused = await p.write(loc, {
				base: read.revision,
				files: new Map([['plan.tjp', f.encodePlanFile('mine\n')]]),
				message: null,
			});
			await rewrite('plan.tjp', f.encodePlanFile('theirs\n'));
			const changed = await f.folderChange(p, loc, base);
			const planNow = await (await (await dir.getFileHandle('plan.tjp')).getFile()).text();
			return {
				touched: touched.kind,
				refused: refused.status,
				changed: changed.kind,
				paths: changed.kind === 'changed' ? changed.paths : [],
				planNow,
			};
		});
		expect(r3).toEqual({
			touched: 'touched',
			refused: 'moved',
			changed: 'changed',
			paths: ['plan.tjp'],
			planNow: 'theirs\n',
		});
	});
});
