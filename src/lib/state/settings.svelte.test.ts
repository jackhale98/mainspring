// SPDX-License-Identifier: GPL-2.0-or-later
// What the Settings sheet holds (settings.svelte.ts): the storage numbers as the browser says them
// now, Install called inside the tap, and the folder auto-save preference acting on the open plan.
import { describe, expect, it, vi } from 'vitest';
import { INSTALL_HINT_KEY } from '../app/settings-view';
import { EDITOR_SIZE_KEY } from './editor-size';
import { FOLDER_AUTOSAVE_KEY } from './folder-autosave';
import { SettingsState, type SettingsHost } from './settings.svelte';

function memory(seed: Record<string, string> = {}) {
	const map = new Map(Object.entries(seed));
	return {
		map,
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => void map.set(k, v),
	};
}

function host(
	over: Partial<SettingsHost['pwa']> = {},
	sync: SettingsHost['sync'] = () => null,
	estimate: NonNullable<SettingsHost['estimate']> = async () => ({
		usage: 38_700_000,
		quota: 4_200_000_000,
	}),
) {
	const prefs = memory();
	const pwa = {
		prefs,
		persisted: null as boolean | null,
		install: vi.fn(async () => 'accepted' as const),
		...over,
	};
	return { prefs, pwa, h: { pwa, sync, estimate, persisted: async () => null } as SettingsHost };
}

describe('load (9.4)', () => {
	it('reads the usage and the quota, undefined until it has', async () => {
		const { h } = host();
		const s = new SettingsState(h);
		expect(s.usage).toBeUndefined();
		await s.load();
		expect(s.usage).toEqual({ usage: 38_700_000, quota: 4_200_000_000 });
	});

	it('asks the browser itself by default, and says null where it cannot', async () => {
		vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 12, quota: 34 }) } });
		const { h } = host();
		const s = new SettingsState({ pwa: h.pwa, sync: h.sync, persisted: async () => null });
		await s.load();
		expect(s.usage).toEqual({ usage: 12, quota: 34 });
		vi.stubGlobal('navigator', {});
		await s.load();
		expect(s.usage).toBeNull();
		vi.unstubAllGlobals();
	});

	it('says null where the browser cannot say', async () => {
		const { h } = host(
			{},
			() => null,
			async () => null,
		);
		const s = new SettingsState(h);
		await s.load();
		expect(s.usage).toBeNull();
	});

	it('asks the browser again whether storage is persistent, keeping what the page knew when it cannot say', async () => {
		const { h, pwa } = host({ persisted: false });
		const s = new SettingsState({ ...h, persisted: async () => true });
		expect(s.persisted).toBe(false);
		await s.load();
		expect(s.persisted).toBe(true);
		const t = new SettingsState({
			...h,
			pwa: { ...pwa, persisted: false },
			persisted: async () => null,
		});
		await t.load();
		expect(t.persisted).toBe(false);
	});

	it('lets the newest read win when the sheet opens twice quickly', async () => {
		let n = 0;
		const sizes = [
			new Promise<{ usage: number; quota: number }>((r) =>
				setTimeout(() => r({ usage: 1, quota: 9 }), 30),
			),
			Promise.resolve({ usage: 2, quota: 9 }),
		];
		const { h } = host(
			{},
			() => null,
			() => sizes[n++]!,
		);
		const s = new SettingsState(h);
		await Promise.all([s.load(), s.load()]);
		expect(s.usage).toEqual({ usage: 2, quota: 9 });
	});
});

describe('install (9.2)', () => {
	it('calls the prompt in the tap itself, before anything is awaited', () => {
		const { h, pwa } = host();
		const s = new SettingsState(h);
		void s.install();
		expect(pwa.install).toHaveBeenCalledTimes(1);
	});

	it('is one press at a time', async () => {
		const { h, pwa } = host();
		const s = new SettingsState(h);
		const first = s.install();
		void s.install();
		expect(pwa.install).toHaveBeenCalledTimes(1);
		await first;
		expect(s.installing).toBe(false);
	});

	it('says a dismissal, once, and stops the hint', async () => {
		const { h, prefs } = host({ install: async () => 'dismissed' });
		const s = new SettingsState(h);
		await s.install();
		expect(s.installNote).toBe('dismissed');
		expect(prefs.map.get(INSTALL_HINT_KEY)).toBe('done');
	});

	it('says nothing when the install was accepted, and stops the hint', async () => {
		const { h, prefs } = host();
		const s = new SettingsState(h);
		await s.install();
		expect(s.installNote).toBe('');
		expect(prefs.map.get(INSTALL_HINT_KEY)).toBe('done');
	});

	it('says so when there was no prompt or it failed, and keeps the hint', async () => {
		const none = host({ install: async () => 'unavailable' });
		const s = new SettingsState(none.h);
		await s.install();
		expect(s.installNote).toBe('unavailable');
		expect(none.prefs.map.has(INSTALL_HINT_KEY)).toBe(false);
		const bad = host({ install: () => Promise.reject(new Error('InvalidStateError')) });
		const t = new SettingsState(bad.h);
		await t.install();
		expect(t.installNote).toBe('unavailable');
		expect(t.installing).toBe(false);
		const thrown = host({
			install: () => {
				throw new Error('boom');
			},
		});
		const u = new SettingsState(thrown.h);
		await u.install();
		expect(u.installNote).toBe('unavailable');
	});
});

describe('Save to the folder automatically (18.6)', () => {
	it('starts as the preference is, off by default', () => {
		expect(new SettingsState(host().h).autoSave).toBe(false);
		const { h, prefs } = host();
		prefs.map.set(FOLDER_AUTOSAVE_KEY, '1');
		expect(new SettingsState(h).autoSave).toBe(true);
	});

	it('is kept as the preference and applied to the open plan now', () => {
		const setAutoSave = vi.fn();
		const { h, prefs } = host({}, () => ({ setAutoSave }));
		const s = new SettingsState(h);
		s.setAutoSave(true);
		expect(s.autoSave).toBe(true);
		expect(prefs.map.get(FOLDER_AUTOSAVE_KEY)).toBe('1');
		expect(setAutoSave).toHaveBeenLastCalledWith(true);
		s.setAutoSave(false);
		expect(prefs.map.get(FOLDER_AUTOSAVE_KEY)).toBe('0');
		expect(setAutoSave).toHaveBeenLastCalledWith(false);
	});

	it('is kept with no plan open, and for a plan whose controller has no such setting', () => {
		const { h, prefs } = host();
		const s = new SettingsState(h);
		expect(() => s.setAutoSave(true)).not.toThrow();
		expect(prefs.map.get(FOLDER_AUTOSAVE_KEY)).toBe('1');
		const t = new SettingsState({ ...h, sync: () => ({}) });
		expect(() => t.setAutoSave(false)).not.toThrow();
	});

	it('leaves a plan in OneDrive or Dropbox alone: that has a switch of its own (ADR-0028 #6)', () => {
		const setAutoSave = vi.fn();
		const location = {
			kind: 'onedrive',
			account: 'a',
			drive: 'd',
			folder: 'f',
			name: 'n',
		} as const;
		const { h } = host({}, () => ({ setAutoSave, location }));
		new SettingsState(h).setAutoSave(true);
		expect(setAutoSave).not.toHaveBeenCalled();
	});
});

describe('the editor text size (T29)', () => {
	it('reads the choice, keeps a new one and has the open editor measure itself', () => {
		const setProperty = vi.fn();
		vi.stubGlobal('document', { documentElement: { style: { setProperty } } });
		const { h, prefs } = host();
		prefs.setItem(EDITOR_SIZE_KEY, 'large');
		const requestMeasure = vi.fn();
		const s = new SettingsState({ ...h, editor: () => ({ requestMeasure }) });
		expect(s.editorSize).toBe('large');
		s.setEditorSize('largest');
		expect(prefs.map.get(EDITOR_SIZE_KEY)).toBe('largest');
		expect(setProperty).toHaveBeenCalledWith('--editor-text-scale', '1.5');
		expect(requestMeasure).toHaveBeenCalledOnce();
		vi.unstubAllGlobals();
	});
});
