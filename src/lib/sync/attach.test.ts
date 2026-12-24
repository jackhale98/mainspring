// SPDX-License-Identifier: GPL-2.0-or-later
// The lazy entry the app loads (attach.ts): the page's provider for a location's kind, and a
// controller of the plan at that location, starting from what the store holds.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createFolderProvider } from '../storage/folder';
import { folderProvider } from '../storage/folder-shared';
import { githubClient } from '../storage/github/github-shared';
import { githubRig } from '../storage/testing/github-rig';
import { memoryHandles } from '../storage/testing/fake-fsa';
import type { PrefStorage } from '../state/storage';
import type { GitHubLocation, ProviderLocation } from '../storage/types';
import { attachSync, placeOf, providerOf } from './attach';
import type { Controller } from './controller.svelte';
import { PLAN } from './merge-testing';
import { syncRig } from './sync-testing';

const made: Controller[] = [];
afterEach(() => {
	for (const c of made.splice(0)) c.dispose();
});

describe('attach', () => {
	it("gives the page's provider for each kind", async () => {
		const gh = githubRig().client;
		githubClient(gh);
		const fp = createFolderProvider({ handles: memoryHandles(), pick: null });
		folderProvider(fp);
		const g = { kind: 'github' } as GitHubLocation;
		expect(await providerOf(g)).toBe(gh.provider);
		expect(await providerOf({ kind: 'folder', handle: 'h', name: 'n' })).toBe(fp);
	});

	it('makes a controller of the plan at its location, from the stored base and queue', async () => {
		const r = await syncRig(PLAN, 'github');
		githubClient(r.gh!.client);
		const d = await r.device();
		d.dispose();
		const stored = (await d.store.open(d.c.core.d.id, { own: true }))!;
		const c = await attachSync({
			id: d.c.core.d.id,
			location: r.loc as ProviderLocation,
			workspace: d.ws,
			history: d.history,
			runner: d.runner as never,
			store: d.store,
			flush: () => Promise.resolve(true),
			stored: { base: stored.base!, queue: stored.queue, conflict: stored.conflict },
			lossy: new Set(),
		});
		made.push(c);
		expect(c.location).toEqual(r.loc);
		expect(c.core.base.revision).toBe(stored.base!.revision);
		expect(await c.sync()).toMatchObject({ kind: 'synced' });
	});

	it('starts a folder plan with the preference "Save to the folder automatically" (18.6, T17)', async () => {
		const r = await syncRig(PLAN, 'folder');
		folderProvider(r.provider as never);
		const d = await r.device();
		d.dispose();
		const stored = (await d.store.open(d.c.core.d.id, { own: true }))!;
		const make = async (prefs: PrefStorage | null) => {
			const c = await attachSync({
				id: d.c.core.d.id,
				location: r.loc as ProviderLocation,
				workspace: d.ws,
				history: d.history,
				runner: d.runner as never,
				store: d.store,
				flush: () => Promise.resolve(true),
				stored: { base: stored.base!, queue: stored.queue, conflict: stored.conflict },
				lossy: new Set(),
				prefs,
			});
			made.push(c);
			return c;
		};
		expect((await make(null)).location).toMatchObject({ kind: 'folder', autoSave: false });
		const on = { getItem: () => '1', setItem: () => undefined };
		expect((await make(on)).location).toMatchObject({ kind: 'folder', autoSave: true });
	});
});

describe('a plan in OneDrive or Dropbox (ADR-0028)', () => {
	it('gets the flows of its own chunk, and its switch from its own preference', async () => {
		const location = {
			kind: 'dropbox',
			account: 'dbx:1',
			folder: 'id:1',
			path: '/plans',
			name: 'plans',
		} as unknown as ProviderLocation;
		const off = { getItem: () => '0', setItem: () => undefined };
		const on = await placeOf({ location });
		expect(on.cloud).toBeDefined();
		expect(on.loc).toMatchObject({ kind: 'dropbox', autoSave: true });
		expect((await placeOf({ location, prefs: off })).loc).toMatchObject({ autoSave: false });
		const folder = { kind: 'folder', handle: 'h', name: 'n' } as const;
		expect((await placeOf({ location: folder })).cloud).toBeUndefined();
	});
});
