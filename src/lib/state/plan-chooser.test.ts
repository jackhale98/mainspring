// SPDX-License-Identifier: GPL-2.0-or-later
// What the chooser offers for files and how each button reaches its picker (plan-chooser.ts; phase-4.md
// 4, 13.4, 25): the buttons follow what the browser can do, not which browser it is, and every picker
// is started by the click handler itself.
import { describe, expect, it, vi } from 'vitest';
import {
	capabilities,
	fileActions,
	pageEnv,
	runFileAction,
	type CapabilityEnv,
	type FileAction,
	type FilesApp,
} from './plan-chooser';

const caps = (o: Partial<CapabilityEnv> = {}) =>
	capabilities({ directoryInput: true, appleTouch: false, ...o });

describe('capabilities', () => {
	it('offers a folder in place only where showDirectoryPicker exists', () => {
		expect(caps({ showDirectoryPicker: () => undefined }).folder).toBe(true);
		expect(caps().folder).toBe(false);
		expect(caps({ showDirectoryPicker: 'nope' }).folder).toBe(false);
	});

	it('offers a folder import where there is a directory input, but not on an iPhone or iPad', () => {
		expect(caps().importFolder).toBe(true);
		expect(caps({ directoryInput: false }).importFolder).toBe(false);
		expect(caps({ appleTouch: true }).importFolder).toBe(false);
	});

	it('reads the page: platform, touch points and the folder picker', () => {
		const win = (platform: string, touch: number, picker?: unknown) =>
			({
				navigator: { platform, maxTouchPoints: touch },
				document: { createElement: () => ({ webkitdirectory: false }) },
				showDirectoryPicker: picker,
			}) as unknown as Window & typeof globalThis;
		expect(pageEnv(win('iPhone', 5)).appleTouch).toBe(true);
		// An iPad that says it is a Mac.
		expect(pageEnv(win('MacIntel', 5)).appleTouch).toBe(true);
		expect(pageEnv(win('MacIntel', 0)).appleTouch).toBe(false);
		expect(pageEnv(win('Win32', 0)).appleTouch).toBe(false);
		expect(pageEnv(win('Win32', 0, () => 1)).showDirectoryPicker).toBeTypeOf('function');
		expect(pageEnv(win('Win32', 0)).directoryInput).toBe(true);
	});
});

describe('the file buttons', () => {
	it('list the chooser’s order, those this browser can do', () => {
		expect(fileActions({ folder: true, importFolder: true })).toEqual([
			'open-folder',
			'open-files',
			'import-folder',
			'save-to',
			'export',
		]);
		// An iPhone: files and export only.
		expect(fileActions({ folder: false, importFolder: false })).toEqual(['open-files', 'export']);
		expect(fileActions({ folder: false, importFolder: true })).toEqual([
			'open-files',
			'import-folder',
			'export',
		]);
	});
});

describe('runFileAction', () => {
	function rig() {
		const app = {
			openFolder: vi.fn(async () => true),
			saveToFolder: vi.fn(async () => null),
			exportPlan: vi.fn(async () => undefined),
		} satisfies FilesApp;
		const pickers = { files: { click: vi.fn() }, folder: { click: vi.fn() } };
		return { app, pickers };
	}

	it('starts the picker or the input inside the call, with nothing awaited first', () => {
		const { app, pickers } = rig();
		const seen: string[] = [];
		pickers.files.click.mockImplementation(() => seen.push('files'));
		pickers.folder.click.mockImplementation(() => seen.push('folder'));
		app.openFolder.mockImplementation(async () => (seen.push('open-folder'), true));
		app.saveToFolder.mockImplementation(async () => (seen.push('save-to'), null));
		app.exportPlan.mockImplementation(async () => void seen.push('export'));
		const all: FileAction[] = ['open-files', 'import-folder', 'open-folder', 'save-to', 'export'];
		// Synchronous: each effect has happened when the call returns, before any microtask.
		for (const a of all) runFileAction(app, a, pickers);
		expect(seen).toEqual(['files', 'folder', 'open-folder', 'save-to', 'export']);
	});

	it('clicks only the input that belongs to the button', () => {
		const { app, pickers } = rig();
		runFileAction(app, 'open-files', pickers);
		expect(pickers.files.click).toHaveBeenCalledTimes(1);
		expect(pickers.folder.click).not.toHaveBeenCalled();
		runFileAction(app, 'import-folder', pickers);
		expect(pickers.folder.click).toHaveBeenCalledTimes(1);
		expect(app.openFolder).not.toHaveBeenCalled();
	});
});
