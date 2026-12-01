// SPDX-License-Identifier: GPL-2.0-or-later
// `app.pwa` (phase-4.md 6.6, 9.2, 9.4): the install prompt kept from the first load, the lazy
// registration chunk, and when persistence is asked for.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_PWA_STATE } from '../../pwa/messages';
import { MARKER_KEY } from '../storage/marker';
import { AppPwa, type InstallPromptEvent } from './pwa.svelte';
import type { PwaWorker } from './pwa-register';

function prefs(entries: Record<string, string> = {}) {
	const m = new Map(Object.entries(entries));
	return {
		getItem: (k: string) => m.get(k) ?? null,
		setItem: (k: string, v: string) => void m.set(k, v),
	};
}

function fakeWorker(): PwaWorker & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		update: () => void calls.push('update'),
		activate: async ({ newer }) => (calls.push(`activate ${newer}`), 'reloading'),
		persist: async (installed) => void calls.push(`persist ${installed}`),
		dispose: () => void calls.push('dispose'),
	};
}

function rig(
	o: {
		build?: string;
		returning?: boolean;
		standalone?: boolean;
		ask?: (answered: string | null) => boolean;
	} = {},
) {
	const win = new EventTarget() as EventTarget & {
		matchMedia: (q: string) => { matches: boolean };
	};
	win.matchMedia = (q) => ({
		matches: o.standalone === true && q === '(display-mode: standalone)',
	});
	const worker = fakeWorker();
	const startPwa = vi.fn(() => worker);
	const load = vi.fn(async () => ({ startPwa }) as unknown as typeof import('./pwa-register'));
	const pwa = new AppPwa({
		build: o.build ?? '3f2a91bc-202611131402',
		prefs: prefs(o.returning ? { [MARKER_KEY]: '1' } : {}),
		win: win as unknown as Window,
		load,
		...(o.ask ? { ask: o.ask } : {}),
	});
	return { pwa, win, worker, load, startPwa };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const UPDATE = { newer: true, reachable: async () => true };

function promptEvent(outcome: 'accepted' | 'dismissed') {
	const e = new Event('beforeinstallprompt', { cancelable: true }) as InstallPromptEvent;
	const prompt = vi.fn(async () => undefined);
	Object.assign(e, { prompt, userChoice: Promise.resolve({ outcome }) });
	return { e, prompt };
}

afterEach(() => vi.unstubAllGlobals());

describe('AppPwa', () => {
	it('starts as the contract says, with nothing loaded', () => {
		const { pwa, load } = rig();
		expect({
			offlineReady: pwa.offlineReady,
			updateWaiting: pwa.updateWaiting,
			installable: pwa.installable,
			installed: pwa.installed,
			persisted: pwa.persisted,
		}).toEqual(INITIAL_PWA_STATE);
		expect(load).not.toHaveBeenCalled();
	});

	it('keeps Chromium’s install prompt from the start and shows it on install()', async () => {
		const { pwa, win } = rig();
		expect(await pwa.install()).toBe('unavailable');
		const { e, prompt } = promptEvent('accepted');
		win.dispatchEvent(e);
		expect(e.defaultPrevented).toBe(true);
		expect(pwa.installable).toBe(true);
		expect(await pwa.install()).toBe('accepted');
		expect(prompt).toHaveBeenCalledTimes(1);
		expect(pwa.installable).toBe(false);
		expect(await pwa.install()).toBe('unavailable');
	});

	it('knows when it runs installed, and asks for persistence after an install', async () => {
		expect(rig({ standalone: true }).pwa.installed).toBe(true);
		const { pwa, win, worker } = rig();
		win.dispatchEvent(promptEvent('accepted').e);
		win.dispatchEvent(new Event('appinstalled'));
		expect(pwa.installed).toBe(true);
		expect(pwa.installable).toBe(false);
		await tick();
		expect(worker.calls).toEqual(['persist true']);
	});

	it('loads the registration chunk once, in an idle task, after start()', async () => {
		vi.stubGlobal('isSecureContext', true);
		const { pwa, load, startPwa } = rig();
		pwa.start();
		pwa.start();
		expect(load).not.toHaveBeenCalled();
		await tick();
		await tick();
		expect(load).toHaveBeenCalledTimes(1);
		expect(startPwa).toHaveBeenCalledWith(pwa);
	});

	it('asks for persistence when a plan is kept, but never on a first visit', async () => {
		const first = rig();
		first.pwa.planKept();
		first.pwa.start();
		await tick();
		await tick();
		expect(first.worker.calls).toEqual([]);
		const later = rig({ returning: true });
		later.pwa.planKept();
		await tick();
		// Not before the first result: the chunk waits for start().
		expect(later.load).not.toHaveBeenCalled();
		later.pwa.start();
		await tick();
		await tick();
		expect(later.worker.calls).toEqual(['persist false']);
		later.pwa.planKept();
		await tick();
		expect(later.worker.calls).toEqual(['persist false', 'persist false']);
	});

	it('has no service worker on a dev server or an origin that is not secure', async () => {
		vi.stubGlobal('isSecureContext', true);
		const dev = rig({ build: 'dev' });
		expect(dev.pwa.supported).toBe(false);
		expect(await dev.pwa.activateUpdate(UPDATE)).toBe('plain');
		dev.pwa.checkForUpdate();
		await tick();
		expect(dev.load).not.toHaveBeenCalled();
		vi.stubGlobal('isSecureContext', false);
		expect(rig().pwa.supported).toBe(false);
	});

	it('hands the update to the chunk where a service worker can run', async () => {
		vi.stubGlobal('isSecureContext', true);
		vi.stubGlobal('navigator', { serviceWorker: {} });
		const { pwa, worker } = rig();
		expect(pwa.supported).toBe(true);
		pwa.start();
		await tick();
		await tick();
		pwa.checkForUpdate();
		await tick();
		expect(await pwa.activateUpdate(UPDATE)).toBe('reloading');
		expect(worker.calls).toEqual(['update', 'activate true']);
	});

	it('asks again after the wait knowing what was confirmed before this Reload (re-check nit)', async () => {
		const ask = vi.fn((answered: string | null) => answered === 'unsaved');
		const { pwa } = rig({ build: 'dev', ask });
		await pwa.activateUpdate({ ...UPDATE, answered: 'unsaved' });
		expect(pwa.ask()).toBe(true);
		expect(ask).toHaveBeenLastCalledWith('unsaved');
		await pwa.activateUpdate(UPDATE);
		expect(pwa.ask()).toBe(false);
		expect(ask).toHaveBeenLastCalledWith(null);
	});

	it('does not look for the worker before the first result; start() does it then (review L3)', async () => {
		vi.stubGlobal('isSecureContext', true);
		vi.stubGlobal('navigator', { serviceWorker: {} });
		const { pwa, worker, load } = rig();
		pwa.checkForUpdate();
		await tick();
		expect(load).not.toHaveBeenCalled();
		pwa.start();
		await tick();
		await tick();
		expect(worker.calls).toEqual(['update']);
	});

	it('stores what autosave holds through the app (review L2)', async () => {
		const flush = vi.fn(async () => true);
		const pwa = new AppPwa({ build: 'b', prefs: prefs(), win: null, flush });
		await pwa.flush();
		expect(flush).toHaveBeenCalledTimes(1);
		await new AppPwa({ build: 'b', prefs: prefs(), win: null }).flush();
	});

	it('tries a chunk that failed to load again next time', async () => {
		const win = new EventTarget() as EventTarget & { matchMedia: () => { matches: boolean } };
		win.matchMedia = () => ({ matches: false });
		const worker = fakeWorker();
		const load = vi
			.fn()
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValue({ startPwa: () => worker });
		const pwa = new AppPwa({
			build: 'b',
			prefs: prefs({ [MARKER_KEY]: '1' }),
			win: win as unknown as Window,
			load,
		});
		pwa.start();
		await tick();
		await tick();
		pwa.planKept();
		await tick();
		expect(load).toHaveBeenCalledTimes(2);
		expect(worker.calls).toEqual(['persist false']);
	});

	it('says how much storage the site uses, or null when the browser cannot', async () => {
		vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 12, quota: 34 }) } });
		expect(await rig().pwa.estimate()).toEqual({ usage: 12, quota: 34 });
		vi.stubGlobal('navigator', {});
		expect(await rig().pwa.estimate()).toBeNull();
	});

	it('stops listening when disposed', () => {
		const { pwa, win } = rig();
		pwa.dispose();
		win.dispatchEvent(promptEvent('accepted').e);
		expect(pwa.installable).toBe(false);
	});
});
