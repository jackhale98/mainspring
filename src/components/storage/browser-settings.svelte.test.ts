// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The values the rows of Settings show for this browser (browser-settings.svelte.ts). What is under
// each row is tested with a phone's sheet (SettingsSheet.svelte.test.ts).
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppState } from '../../lib/state/app.svelte';
import { githubClient } from '../../lib/storage/github/github-shared';
import { githubRig } from '../../lib/storage/testing/github-rig';
import { BrowserSettings } from './browser-settings.svelte';

beforeEach(() => {
	window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
	vi.stubGlobal('navigator', {
		platform: 'Linux',
		maxTouchPoints: 0,
		storage: {
			estimate: async () => ({ usage: 38_700_000, quota: 4_200_000_000 }),
			persisted: async () => true,
		},
	});
	githubClient(githubRig().client);
});
afterEach(() => vi.unstubAllGlobals());

const make = (pwa: Record<string, unknown> = {}) =>
	new BrowserSettings({
		sync: null,
		pwa: {
			prefs: { getItem: () => null, setItem: () => undefined },
			persisted: null,
			installed: false,
			installable: false,
			supported: true,
			offlineReady: true,
			offlineFailed: false,
			...pwa,
		},
	} as unknown as AppState);

it('says each setting in a few words, once the browser has said its own', async () => {
	const s = make();
	expect(s.value('offline')).toBe('Ready');
	expect(s.value('editor')).toBe('Standard');
	expect(s.value('storage')).toBe('');
	expect(s.value('github')).toBe('');
	s.load();
	await vi.waitFor(() => expect(s.value('github')).toBe('None'));
	expect(s.value('storage')).toBe('38.7 MB used');
	s.dispose();
});

it('has only the parts this browser can use', () => {
	expect(make({ supported: false }).parts).toEqual(['editor', 'storage', 'github']);
	expect(make({ installable: true }).parts).toContain('install');
});
