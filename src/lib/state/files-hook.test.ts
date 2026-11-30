// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The end-to-end hook for files and folders (files-hook.ts): it calls the app's own methods and
// leaves nothing behind once uninstalled.
import { describe, expect, it, vi } from 'vitest';
import { FILES_HOOK_KEY, installFilesHook, type FilesHook } from './files-hook';

function fakeApp() {
	return {
		openFolder: vi.fn(async () => true),
		saveToFolder: vi.fn(async () => ({ kind: 'cancelled' }) as const),
		exportPlan: vi.fn(async () => undefined),
		planLocation: { kind: 'browser' } as const,
	};
}

const hook = (): FilesHook =>
	(window as unknown as Record<string, FilesHook>)[FILES_HOOK_KEY] as FilesHook;

describe('files hook', () => {
	it('calls the app’s own methods, and is gone once uninstalled', async () => {
		const app = fakeApp();
		const off = installFilesHook(app);
		expect(await hook().openFolder()).toBe(true);
		expect(await hook().saveToFolder()).toEqual({ kind: 'cancelled' });
		await hook().exportPlan();
		expect(app.exportPlan).toHaveBeenCalled();
		expect(hook().location()).toEqual({ kind: 'browser' });
		off();
		expect(FILES_HOOK_KEY in window).toBe(false);
		expect(document.querySelector('input')).toBeNull();
	});
});
