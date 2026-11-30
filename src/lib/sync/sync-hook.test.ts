// SPDX-License-Identifier: GPL-2.0-or-later
// The end-to-end hook (sync-hook.ts, `?hooks=sync`): installed on the window and removed again; it
// reads the open plan's controller (none: nulls), replaces text as typing does, and records the
// statuses the controller shows.
import { afterEach, describe, expect, it } from 'vitest';
import type { AppState } from '../state/app.svelte';
import { PLAN } from './merge-testing';
import { syncRig, type Device } from './sync-testing';
import { installSyncHook, SYNC_HOOK_KEY, type SyncHook } from './sync-hook';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

function fakeDocument(): { doc: Document; win: Record<string, unknown> } {
	const win: Record<string, unknown> = {};
	return { doc: { defaultView: win } as unknown as Document, win };
}

describe('the sync hook', () => {
	it('is installed on the window, and removed by its uninstall', async () => {
		const { doc, win } = fakeDocument();
		const app = { sync: null, workspace: null } as unknown as AppState;
		const off = installSyncHook(app, doc);
		const hook = win[SYNC_HOOK_KEY] as SyncHook;
		expect(hook.ready()).toBe(false);
		expect(hook.status()).toBeNull();
		expect(await hook.save()).toBeNull();
		expect(hook.conflicts()).toBeNull();
		expect(hook.texts()).toEqual({});
		off();
		expect(win[SYNC_HOOK_KEY]).toBeUndefined();
	});

	it('drives the controller: text as typed, the statuses it showed, a commit', async () => {
		const r = await syncRig(PLAN, 'github');
		const d = await r.device();
		opened.push(d);
		const { doc, win } = fakeDocument();
		installSyncHook({ sync: d.c, workspace: d.ws } as unknown as AppState, doc);
		const hook = win[SYNC_HOOK_KEY] as SyncHook;
		expect(hook.ready()).toBe(true);
		hook.watch();
		expect(hook.replaceText('plan.tjp', 'effort 3d', 'effort 4d')).toBe(true);
		expect(hook.replaceText('plan.tjp', 'no such text', '')).toBe(false);
		expect(hook.texts()['plan.tjp']).toContain('effort 4d');
		expect(await hook.save()).toMatchObject({ kind: 'synced', pushed: 1 });
		expect(hook.statuses()).toContain('working:committing');
		expect(hook.statuses().at(-1)).toBe('saved');
		expect(hook.queue()).toEqual([]);
	});
});
