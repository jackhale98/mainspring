// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// Settings (SettingsSheet.svelte, T17): the sections that exist for the browser's state, the numbers as
// the browser says them, Install app called inside the tap, the iOS steps, the folder toggle acting on
// the open plan, Reload storing first, and T15's account list with Sign out.
import 'fake-indexeddb/auto';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INSTALL_HINT_KEY } from '../../lib/app/settings-view';
import { FOLDER_AUTOSAVE_KEY } from '../../lib/state/folder-autosave';
import type { AppState } from '../../lib/state/app.svelte';
import type { AppUpdates } from '../../lib/state/updates.svelte';
import { githubClient } from '../../lib/storage/github/github-shared';
import { githubRig } from '../../lib/storage/testing/github-rig';
import { strings } from '../../lib/strings';
import { settingsStrings as S } from '../../lib/strings-settings';
import SettingsSheet from './SettingsSheet.svelte';

const mounted: Array<ReturnType<typeof mount>> = [];
const later = (ms = 0) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
	// jsdom has no modal dialog: `open` is all the sheet needs here.
	HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
		this.setAttribute('open', '');
	};
	HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
		this.removeAttribute('open');
	};
	window.matchMedia = ((query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => undefined,
		removeEventListener: () => undefined,
	})) as unknown as typeof window.matchMedia;
	Object.defineProperty(window, 'visualViewport', { value: null, configurable: true });
	githubClient(githubRig().client);
});
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
	vi.unstubAllGlobals();
});

interface Over {
	pwa?: Record<string, unknown>;
	platform?: string;
	folders?: boolean;
	estimate?: { usage: number; quota: number } | null;
	persisted?: boolean;
	sync?: { setAutoSave: (on: boolean) => void } | null;
	updates?: boolean;
}

function setup(o: Over = {}) {
	const map = new Map<string, string>();
	const prefs = {
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
	};
	const install = vi.fn(async () => 'accepted' as const);
	const reloadAsking = vi.fn(async () => true);
	const flush = vi.fn(async () => true);
	const app = $state({
		settingsOpen: true,
		reloadQuestion: null,
		sync: o.sync ?? null,
		flush,
		pwa: {
			prefs,
			persisted: null as boolean | null,
			installed: false,
			installable: false,
			supported: true,
			offlineReady: false,
			offlineFailed: false,
			install,
			...o.pwa,
		},
	});
	const updates = $state({
		status: 'current',
		checking: false,
		build: { id: 'abc123-1', builtAt: '2026-12-02T10:00:00Z' },
		checkNow: vi.fn(async () => 'current'),
		reloadAsking,
	});
	vi.stubGlobal('navigator', {
		platform: o.platform ?? 'Linux x86_64',
		maxTouchPoints: 0,
		storage: {
			estimate: async () =>
				o.estimate === null
					? Promise.reject(new Error('no'))
					: (o.estimate ?? { usage: 38_700_000, quota: 4_200_000_000 }),
			persisted: async () => o.persisted ?? false,
		},
	});
	if (o.folders) vi.stubGlobal('showDirectoryPicker', () => undefined);
	const target = document.createElement('div');
	document.body.append(target);
	mounted.push(
		mount(SettingsSheet, {
			target,
			props: {
				app: app as unknown as AppState,
				updates: (o.updates === false ? undefined : updates) as unknown as AppUpdates,
			},
		}),
	);
	flushSync();
	const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
	return { app, updates, map, install, reloadAsking, flush, q };
}

describe('the sections', () => {
	it('shows Offline only where a service worker can run, in the words of its state', async () => {
		const none = setup({ pwa: { supported: false } });
		expect(none.q('settings-offline')).toBeNull();
		for (const m of mounted.splice(0)) void unmount(m);
		document.body.innerHTML = '';

		const a = setup();
		expect(a.q('settings-offline')?.textContent?.trim()).toBe(S.offline.preparing);
		a.app.pwa.offlineFailed = true;
		flushSync();
		expect(a.q('settings-offline')?.textContent?.trim()).toBe(S.offline.failed);
		a.app.pwa.offlineReady = true;
		flushSync();
		expect(a.q('settings-offline')?.textContent?.trim()).toBe(S.offline.ready);
		expect(a.q('settings-offline')?.dataset['state']).toBe('ready');
	});

	it('says whether the browser keeps the storage, and how much is used of how much', async () => {
		const s = setup({ persisted: true });
		await later(5);
		flushSync();
		expect(s.q('settings-persisted')?.textContent?.trim()).toBe(S.storage.persistent);
		expect(s.q('settings-usage')?.textContent?.trim()).toBe('38.7 MB of 4.2 GB');
	});

	it('says plainly when storage is not persistent, and when the browser cannot say what is used', async () => {
		const s = setup({ persisted: false, estimate: null });
		await later(5);
		flushSync();
		expect(s.q('settings-persisted')?.textContent?.trim()).toBe(S.storage.notPersistent);
		expect(s.q('settings-usage')?.textContent?.trim()).toBe(S.storage.usageUnknown);
	});

	it('shows the version and the update controls (reusing the app’s words)', () => {
		const s = setup();
		expect(s.q('settings-version')?.textContent).toContain('abc123');
		const text = s.q('settings-section-updates')?.textContent ?? '';
		expect(text).toContain('Check for updates');
		expect(text).toContain('Reload');
	});

	it('has the folder toggle only where folders exist', () => {
		expect(setup().q('settings-section-folder')).toBeNull();
		for (const m of mounted.splice(0)) void unmount(m);
		document.body.innerHTML = '';
		expect(setup({ folders: true }).q('settings-section-folder')).not.toBeNull();
	});
});

describe('Install (9.2, 18.21)', () => {
	it('is not there where the browser offers no way, or once installed', () => {
		expect(setup().q('settings-install')).toBeNull();
		for (const m of mounted.splice(0)) void unmount(m);
		document.body.innerHTML = '';
		const s = setup({ pwa: { installed: true, installable: true } });
		expect(s.q('settings-install')).toBeNull();
		expect(s.q('settings-ios-steps')).toBeNull();
	});

	it('has Install app where the prompt is kept, called in the click itself', () => {
		const s = setup({ pwa: { installable: true } });
		const button = s.q('settings-install') as HTMLButtonElement;
		expect(button.textContent?.trim()).toBe(S.install.button);
		button.click();
		// No await between the tap and the prompt.
		expect(s.install).toHaveBeenCalledTimes(1);
	});

	it('says a dismissed prompt once, and keeps the hint away', async () => {
		const s = setup({ pwa: { installable: true, install: vi.fn(async () => 'dismissed') } });
		(s.q('settings-install') as HTMLButtonElement).click();
		await later(5);
		flushSync();
		expect(s.q('settings-install-note')?.textContent?.trim()).toBe(S.install.dismissed);
		expect(s.map.get(INSTALL_HINT_KEY)).toBe('done');
	});

	it('shows the Add to Home Screen steps on an iPhone, and no button', () => {
		const s = setup({ platform: 'iPhone' });
		expect(s.q('settings-install')).toBeNull();
		const steps = s.q('settings-ios-steps');
		expect(steps?.querySelectorAll('li')).toHaveLength(S.install.iosSteps.length);
		expect(steps?.textContent).toContain('Add to Home Screen');
	});
});

describe('Save to the folder automatically (18.6)', () => {
	it('is off by default, kept as the preference, and acts on the open plan now', () => {
		const setAutoSave = vi.fn();
		const s = setup({ folders: true, sync: { setAutoSave } });
		const box = s.q('settings-autosave') as HTMLInputElement;
		expect(box.checked).toBe(false);
		expect(document.querySelector(`label[for="${box.id}"]`)?.textContent).toBe(S.folder.autoSave);
		box.checked = true;
		box.dispatchEvent(new Event('change', { bubbles: true }));
		expect(s.map.get(FOLDER_AUTOSAVE_KEY)).toBe('1');
		expect(setAutoSave).toHaveBeenCalledWith(true);
	});

	it('starts checked when the preference is on', () => {
		const map = new Map([[FOLDER_AUTOSAVE_KEY, '1']]);
		const s = setup({
			folders: true,
			pwa: { prefs: { getItem: (k: string) => map.get(k) ?? null, setItem: () => undefined } },
		});
		expect((s.q('settings-autosave') as HTMLInputElement).checked).toBe(true);
	});
});

describe('Reload (ADR-0012)', () => {
	it('stores what autosave holds first, then asks with the app’s question', async () => {
		const s = setup();
		(s.q('settings-reload') as HTMLButtonElement).click();
		expect(s.flush).toHaveBeenCalledTimes(1);
		await later(0);
		expect(s.reloadAsking).toHaveBeenCalledWith(null);
	});
});

describe('the GitHub accounts (T15’s list)', () => {
	it('says when none is signed in', async () => {
		const s = setup();
		await later(20);
		flushSync();
		expect(s.q('settings-no-account')?.textContent?.trim()).toBe(S.github.none);
	});

	it('lists the accounts on this device and signs one out', async () => {
		const r = githubRig();
		r.gh.seedRepo({
			owner: 'octo',
			name: 'plans',
			files: { 'plan.tjp': 'project p "P" 2027-01-04 +1m\n' },
		});
		await r.signIn();
		githubClient(r.client);
		const s = setup();
		await later(30);
		flushSync();
		const row = document.querySelector<HTMLElement>('[data-account="octo"]');
		expect(row?.textContent).toContain('Token');
		const out = row?.querySelector<HTMLButtonElement>('button');
		expect(out?.getAttribute('aria-label')).toBe('Sign out octo');
		out?.click();
		await later(30);
		flushSync();
		expect(document.querySelector('[data-account="octo"]')).toBeNull();
		expect(s.q('settings-no-account')).not.toBeNull();
		expect(s.q('settings-signed-out')).not.toBeNull();
	});
});

describe('open and closed', () => {
	it('closing sets settingsOpen false', async () => {
		const s = setup();
		const close = [...document.querySelectorAll('button')].find(
			(b) => b.textContent?.trim() === strings.editor.close,
		);
		close?.click();
		await later(300);
		expect(s.app.settingsOpen).toBe(false);
	});
});
