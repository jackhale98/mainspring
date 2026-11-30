// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The chooser's pickers open in the tap (phase-4.md 25; plan-chooser.ts): once `warmFiles` has loaded
// the chunk, `openFolder` and `saveToFolder` call the folder picker before they return, not after an
// `await`; and Save to… from the control says what happened. On the in-memory File System Access fake.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
