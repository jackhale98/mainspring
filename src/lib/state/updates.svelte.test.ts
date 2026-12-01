// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { AppUpdates } from './updates.svelte';

const build = { id: 'a-1', builtAt: '2026-11-13T14:00:00Z' };
const deployed = (id: string) => vi.fn(async () => ({ ok: true, json: async () => ({ id }) }));

describe('AppUpdates', () => {
	it('reports a newer deployed build when asked', async () => {
		const u = new AppUpdates({ build, url: '/version.json', fetch: deployed('b-2') });
		expect(u.status).toBe('unknown');
		expect(await u.checkNow()).toBe('available');
		expect(u.status).toBe('available');
		expect(u.checking).toBe(false);
		u.stop();
	});

	it('says current when the deployed build is this one', async () => {
		const u = new AppUpdates({ build, url: '/version.json', fetch: deployed('a-1') });
		expect(await u.checkNow()).toBe('current');
		u.stop();
	});

	it('asks before a reload would discard unsaved changes, and keeps the page on no', async () => {
		const reload = vi.fn();
		const u = new AppUpdates({
			build,
			url: '/version.json',
			fetch: deployed('b-2'),
			location: { href: 'https://x.test/app', reload },
		});
		expect(await u.reload('unsaved', () => false)).toBe(false);
		expect(reload).not.toHaveBeenCalled();
		expect(await u.reload('unsaved', () => true)).toBe(true);
		expect(await u.reload(null, () => false)).toBe(true);
		expect(reload).toHaveBeenCalledTimes(2);
	});

	it("reloadAsking puts the app's question to the user when work would be lost", async () => {
		const reload = vi.fn();
		const confirm = vi.fn(() => false);
		vi.stubGlobal('confirm', confirm);
		const u = new AppUpdates({
			build,
			url: '/version.json',
			fetch: deployed('b-2'),
			location: { href: 'https://x.test/app', reload },
		});
		expect(await u.reloadAsking('unsaved')).toBe(false);
		expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/discards your changes/));
		expect(await u.reloadAsking('saving')).toBe(false);
		expect(confirm).toHaveBeenLastCalledWith(
			expect.stringMatching(/save or a commit is still running/),
		);
		expect(await u.reloadAsking('conflict')).toBe(false);
		expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/conflict view/));
		expect(reload).not.toHaveBeenCalled();
		expect(await u.reloadAsking(null)).toBe(true);
		expect(confirm).toHaveBeenCalledTimes(3);
		vi.unstubAllGlobals();
	});
});

describe('AppUpdates with a service worker (ADR-0012 #6)', () => {
	function worker(
		o: { waiting?: boolean; result?: 'reloading' | 'plain' | 'kept'; failed?: boolean } = {},
	) {
		return {
			updateWaiting: o.waiting ?? false,
			supported: true,
			offlineReady: false,
			offlineFailed: o.failed ?? false,
			checkForUpdate: vi.fn(),
			flush: vi.fn(async () => true),
			activateUpdate: vi.fn(
				async (_: { newer: boolean; reachable: () => Promise<boolean> }) => o.result ?? 'plain',
			),
		};
	}

	it('offers Reload while a new service worker waits, before any version check', () => {
		const w = worker({ waiting: true });
		const u = new AppUpdates({ build, url: '/version.json', fetch: deployed('a-1'), worker: w });
		expect(u.status).toBe('available');
		w.updateWaiting = false;
		expect(u.status).toBe('unknown');
	});

	it('asks the browser for the new service worker once the version check finds a newer build', async () => {
		const w = worker();
		const u = new AppUpdates({ build, url: '/version.json', fetch: deployed('b-2'), worker: w });
		await u.checkNow();
		await u.checkNow();
		expect(w.checkForUpdate).toHaveBeenCalledTimes(1);
		u.stop();
	});

	it('tries a failed install again on every check (review L5)', async () => {
		const w = worker({ failed: true });
		const u = new AppUpdates({ build, url: '/version.json', fetch: deployed('a-1'), worker: w });
		await u.checkNow();
		await u.checkNow();
		expect(w.checkForUpdate).toHaveBeenCalledTimes(2);
		u.stop();
	});

	it('reloads through the waiting service worker, else plainly after one more store', async () => {
		const reload = vi.fn();
		const loc = { href: 'https://x.test/app', reload };
		const takes = worker({ waiting: true, result: 'reloading' });
		const u = new AppUpdates({
			build,
			url: '/v',
			fetch: deployed('b-2'),
			worker: takes,
			location: loc,
		});
		expect(await u.reload('unsaved', () => true)).toBe(true);
		// What was confirmed goes with it, so the question after the wait is not the same one again.
		expect(takes.activateUpdate).toHaveBeenCalledWith(
			expect.objectContaining({ newer: false, answered: 'unsaved' }),
		);
		expect(reload).not.toHaveBeenCalled();
		const plain = worker();
		const v = new AppUpdates({
			build,
			url: '/v',
			fetch: deployed('b-2'),
			worker: plain,
			location: loc,
		});
		await v.checkNow();
		expect(await v.reload(null, () => true)).toBe(true);
		expect(plain.activateUpdate).toHaveBeenCalledWith(expect.objectContaining({ newer: true }));
		expect(plain.flush).toHaveBeenCalledTimes(1);
		expect(reload).toHaveBeenCalledTimes(1);
		v.stop();
	});

	it('keeps the page and the offer when nothing newer can come now, and says why (review B1)', async () => {
		const reload = vi.fn();
		const say = vi.fn();
		const kept = worker({ result: 'kept' });
		const u = new AppUpdates({
			build,
			url: '/v',
			fetch: deployed('b-2'),
			worker: kept,
			location: { href: 'https://x.test/app', reload },
			say,
		});
		await u.checkNow();
		expect(await u.reload(null, () => true)).toBe(false);
		expect(reload).not.toHaveBeenCalled();
		expect(u.status).toBe('available');
		expect(say).toHaveBeenCalledWith(expect.stringMatching(/offline: the new version loads/));
		u.stop();
	});

	it('tells the worker whether the network gives the page just now', async () => {
		const offline = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		const w = worker({ result: 'kept' });
		const u = new AppUpdates({
			build,
			url: '/v',
			fetch: offline,
			worker: w,
			location: { href: 'https://x.test/app', reload: vi.fn() },
		});
		await u.reload(null, () => true);
		const reachable = w.activateUpdate.mock.calls[0]![0].reachable;
		expect(await reachable()).toBe(false);
		expect(offline).toHaveBeenCalledWith('https://x.test/app', { cache: 'reload' });
	});

	it('says whether the app is ready to work offline, where it can be', () => {
		const w = worker();
		const u = new AppUpdates({ build, url: '/v', worker: w });
		expect(u.offline).toBe('preparing');
		w.offlineFailed = true;
		expect(u.offline).toBe('failed');
		w.offlineReady = true;
		expect(u.offline).toBe('ready');
		w.supported = false;
		expect(u.offline).toBeNull();
		expect(new AppUpdates({ build, url: '/v' }).offline).toBeNull();
	});
});
