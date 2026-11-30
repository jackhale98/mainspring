// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The chooser's pickers open in the tap (phase-4.md 25; plan-chooser.ts): once `warmFiles` has loaded
// the chunk, `openFolder` and `saveToFolder` call the folder picker before they return, not after an
// `await`; and Save to… from the control says what happened. On the in-memory File System Access fake.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strings } from '../strings';
import { createFolderProvider } from '../storage/folder';
import { FakeFs, memoryHandles } from '../storage/testing/fake-fsa';
import { folderProvider } from './plan-files';
import { browser, disposeOpened, ready } from './plan-files-testing';

afterEach(disposeOpened);

/** A provider whose picker is a spy that answers with `fs`'s folder. */
function spied(fs: FakeFs) {
	const pick = vi.fn(async () => fs.root);
	folderProvider(createFolderProvider({ handles: memoryHandles(), pick }));
	return pick;
}

describe('the pickers open in the tap', () => {
	it('Open folder calls the folder picker before it returns, once the chunk is warm', async () => {
		const b = browser(new FakeFs('acme'));
		const pick = spied(b.fs);
		const a = await ready(b.tab());
		await a.warmFiles();
		const opening = a.openFolder();
		expect(pick).toHaveBeenCalledTimes(1);
		await opening;
	});

	it('Save to folder calls the folder picker before it returns, once the chunk is warm', async () => {
		const b = browser(new FakeFs('dest'));
		const pick = spied(b.fs);
		const a = await ready(b.tab());
		await a.warmFiles();
		const saving = a.saveToFolder();
		expect(pick).toHaveBeenCalledTimes(1);
		const outcome = await saving;
		expect(outcome?.kind).toBe('synced');
		expect(a.planLocation).toMatchObject({ kind: 'folder', name: 'dest' });
	});

	it('Save to folder writes nothing when the picker is closed', async () => {
		const b = browser(new FakeFs('dest'));
		const closed = Object.assign(new Error('closed'), { name: 'AbortError' });
		folderProvider(
			createFolderProvider({
				handles: memoryHandles(),
				pick: () => Promise.reject(closed),
			}),
		);
		const a = await ready(b.tab());
		await a.warmFiles();
		expect(await a.saveToFolder()).toBeNull();
		expect(a.planLocation).toEqual({ kind: 'browser' });
	});

	it('Save to folder does not open the picker for a plan that is already in a folder', async () => {
		const fs = new FakeFs('acme');
		fs.put('plan.tjp', 'project p "P" 2026-01-05 +1m\n');
		const b = browser(fs);
		const pick = spied(b.fs);
		const a = await ready(b.tab());
		await a.warmFiles();
		expect(await a.openFolder()).toBe(true);
		expect(a.planLocation.kind).toBe('folder');
		pick.mockClear();
		const say = vi.spyOn(a.edits!, 'say');
		const outcome = await a.saveToFolder();
		expect(pick).not.toHaveBeenCalled();
		expect(outcome).toMatchObject({ kind: 'failed', error: { kind: 'unsupported' } });
		// Nothing is said that it could finish: it is not a save that failed halfway.
		expect(say).not.toHaveBeenCalled();
	});

	it('still works cold: the chunk loads first, then the picker', async () => {
		const b = browser(new FakeFs('acme'));
		const pick = spied(b.fs);
		const a = await ready(b.tab());
		const opening = a.openFolder();
		expect(pick).not.toHaveBeenCalled();
		await opening;
		expect(pick).toHaveBeenCalledTimes(1);
	});
});

describe('the chunks behind the buttons', () => {
	it('are ready once warmed, and not before', async () => {
		const b = browser(new FakeFs('acme'));
		spied(b.fs);
		const a = await ready(b.tab());
		expect(a.filesLoad).toBe('idle');
		const warming = a.warmFiles();
		expect(a.filesLoad).toBe('loading');
		await warming;
		expect(a.filesLoad).toBe('ready');
	});

	it('Export reaches the share sheet before it returns, once warm (the tap, on an iPhone)', async () => {
		const share = vi.fn(async () => undefined);
		vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined }));
		Object.defineProperty(navigator, 'share', { value: share, configurable: true });
		Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
		try {
			const b = browser(new FakeFs('acme'));
			const a = await ready(b.tab());
			await a.warmFiles();
			const exporting = a.exportPlan();
			expect(share).toHaveBeenCalledTimes(1);
			await exporting;
		} finally {
			Reflect.deleteProperty(navigator, 'share');
			Reflect.deleteProperty(navigator, 'canShare');
			vi.unstubAllGlobals();
		}
	});

	it('say so, once, when they cannot be loaded; the call resolves and the buttons wait', async () => {
		const b = browser(new FakeFs('acme'), { files: () => Promise.reject(new Error('offline')) });
		const a = await ready(b.tab());
		const say = vi.spyOn(a.edits!, 'say');
		await a.warmFiles();
		expect(a.filesLoad).toBe('failed');
		// A call that needs them says it, and answers as a call that did nothing does.
		expect(await a.openFolder()).toBe(false);
		expect(await a.saveToFolder()).toBeNull();
		await a.exportPlan();
		expect(say).toHaveBeenCalledWith(strings.keep.loadFailed, true);
		expect(say).toHaveBeenCalledTimes(3);
	});
});
