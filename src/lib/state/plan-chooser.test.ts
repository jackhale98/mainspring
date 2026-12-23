// SPDX-License-Identifier: GPL-2.0-or-later
// What the chooser offers for files and how each button reaches its picker (plan-chooser.ts; phase-4.md
// 4, 13.4, 25): the buttons follow what the browser can do, not which browser it is, and every picker
// is started by the click handler itself.
import { describe, expect, it, vi } from 'vitest';
import {
	canSaveTo,
	canSaveToGitHub,
	capabilities,
	fileActions,
	isProjectFile,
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

const HERE = { location: { kind: 'browser' }, readOnly: false } as const;

describe('the file buttons', () => {
	it('list the chooser’s order, those this browser can do', () => {
		expect(fileActions({ folder: true, importFolder: true }, HERE)).toEqual([
			'open-folder',
			'open-files',
			'import-folder',
			'import-project',
			'open-github',
			'save-to',
			'save-to-github',
			'export',
		]);
		// An iPhone: files, GitHub and export only.
		expect(fileActions({ folder: false, importFolder: false }, HERE)).toEqual([
			'open-files',
			'import-project',
			'open-github',
			'save-to-github',
			'export',
		]);
		expect(fileActions({ folder: false, importFolder: true }, HERE)).toEqual([
			'open-files',
			'import-folder',
			'import-project',
			'open-github',
			'save-to-github',
			'export',
		]);
	});
});

describe('Save to folder…', () => {
	const caps = { folder: true, importFolder: true };
	it('is offered only for a plan that lives in this browser, in a tab that holds it', () => {
		expect(canSaveTo(HERE.location, false, caps)).toBe(true);
		expect(canSaveTo(HERE.location, true, caps)).toBe(false);
		expect(canSaveTo({ kind: 'folder', handle: 'h', name: 'acme' }, false, caps)).toBe(false);
		expect(
			canSaveTo(
				{ kind: 'github', account: 'a', owner: 'o', repo: 'r', branch: 'main', dir: '' },
				false,
				caps,
			),
		).toBe(false);
		expect(canSaveTo(HERE.location, false, { folder: false })).toBe(false);
	});

	it('leaves the chooser’s list when the plan is in a folder or read-only', () => {
		const folder = { kind: 'folder', handle: 'h', name: 'acme' } as const;
		expect(fileActions(caps, { location: folder, readOnly: false })).not.toContain('save-to');
		expect(fileActions(caps, { location: HERE.location, readOnly: true })).not.toContain('save-to');
		expect(fileActions(caps, HERE)).toContain('save-to');
		// Open folder stays: it opens another plan, whatever this one is.
		expect(fileActions(caps, { location: folder, readOnly: true })).toContain('open-folder');
	});
});

describe('runFileAction', () => {
	function rig() {
		const app = {
			openFolder: vi.fn(async () => true),
			saveToFolder: vi.fn(async () => null),
			exportPlan: vi.fn(async () => undefined),
			githubAsk: null as FilesApp['githubAsk'],
		} satisfies FilesApp;
		const pickers = {
			files: { click: vi.fn() },
			folder: { click: vi.fn() },
			project: { click: vi.fn() },
		};
		return { app, pickers };
	}

	it('starts the picker or the input inside the call, with nothing awaited first', () => {
		const { app, pickers } = rig();
		const seen: string[] = [];
		pickers.files.click.mockImplementation(() => seen.push('files'));
		pickers.folder.click.mockImplementation(() => seen.push('folder'));
		pickers.project.click.mockImplementation(() => seen.push('project'));
		app.openFolder.mockImplementation(async () => (seen.push('open-folder'), true));
		app.saveToFolder.mockImplementation(async () => (seen.push('save-to'), null));
		app.exportPlan.mockImplementation(async () => void seen.push('export'));
		const all: FileAction[] = [
			'open-files',
			'import-folder',
			'import-project',
			'open-folder',
			'save-to',
			'export',
		];
		// Synchronous: each effect has happened when the call returns, before any microtask.
		for (const a of all) runFileAction(app, a, pickers);
		expect(seen).toEqual(['files', 'folder', 'project', 'open-folder', 'save-to', 'export']);
	});

	it('opens the GitHub sheet in the tap, for Open or Save, and starts no picker', () => {
		const { app, pickers } = rig();
		runFileAction(app, 'open-github', pickers);
		expect(app.githubAsk).toEqual({ mode: 'open' });
		runFileAction(app, 'save-to-github', pickers);
		expect(app.githubAsk).toEqual({ mode: 'save' });
		expect(pickers.files.click).not.toHaveBeenCalled();
		expect(pickers.folder.click).not.toHaveBeenCalled();
		expect(app.openFolder).not.toHaveBeenCalled();
	});

	it('Save to GitHub… is for a plan only in this browser, in a tab that holds it', () => {
		const gh = {
			kind: 'github',
			account: 'a',
			owner: 'o',
			repo: 'r',
			branch: 'main',
			dir: '',
		} as const;
		expect(canSaveToGitHub(HERE.location, false)).toBe(true);
		expect(canSaveToGitHub(HERE.location, true)).toBe(false);
		expect(canSaveToGitHub(gh, false)).toBe(false);
		expect(canSaveToGitHub({ kind: 'folder', handle: 'h', name: 'x' }, false)).toBe(false);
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

it('tells a Microsoft Project file by its name', () => {
	for (const n of ['a.xml', 'Plan 2.XML', 'a.mpp', 'a.mpt']) expect(isProjectFile(n)).toBe(true);
	for (const n of ['a.tjp', 'a.tji', 'xml', 'a.xml.tjp']) expect(isProjectFile(n)).toBe(false);
});
