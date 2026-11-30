// SPDX-License-Identifier: GPL-2.0-or-later
// When the controller syncs by itself (phase-4.md 6.3, 7.2, 7.3; controller.svelte.ts): GitHub on
// `online` (the queue goes out) and on focus at most once a minute; a folder on focus and when the
// page is shown again (external changes, never by polling); and Reconnect asks for access first.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page } from './controller.svelte';
import { PLAN } from './merge-testing';
import { DIR, remoteTexts, syncRig, type Device } from './sync-testing';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

function page(): Page {
	const doc = Object.assign(new EventTarget(), {
		visibilityState: 'visible' as DocumentVisibilityState,
	});
	return { win: new EventTarget(), doc };
}

describe('when it syncs (6.3, 7.3)', () => {
	it('GitHub: online sends the queue; focus pulls, at most once a minute', async () => {
		const r = await syncRig(PLAN, 'github');
		let online = false;
		const p = page();
		const d = await r.device({ online: () => online, page: p });
		opened.push(d);
		d.type('plan.tjp', 'effort 3d', 'effort 4d');
		expect((await d.c.save()).kind).toBe('queued');
		online = true;
		p.win.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(d.c.status.kind).toBe('saved'));
		expect(remoteTexts(r)['plan.tjp']).toContain('effort 4d');
		r.gh!.gh.commit('octo/plans', {
			files: { [`${DIR}/more.tji`]: PLAN['more.tji'].replace('1d', '5d') },
		});
		p.win.dispatchEvent(new Event('focus'));
		await vi.waitFor(() => expect(d.texts()['more.tji']).toContain('effort 5d'));
		const refs = r.gh!.gh.requestsOf('ref').length;
		p.win.dispatchEvent(new Event('focus'));
		await d.c.sync();
		// The second focus within a minute asked nothing; only the explicit sync did.
		expect(r.gh!.gh.requestsOf('ref').length).toBe(refs + 1);
	});

	it('a folder: focus and the page shown again read the folder, never a timer', async () => {
		const r = await syncRig(PLAN, 'folder');
		const p = page();
		const d = await r.device({ page: p });
		opened.push(d);
		r.fs!.advance(5000);
		r.fs!.put('more.tji', PLAN['more.tji'].replace('1d', '5d'));
		p.win.dispatchEvent(new Event('focus'));
		await vi.waitFor(() => expect(d.texts()['more.tji']).toContain('effort 5d'));
		r.fs!.advance(5000);
		r.fs!.put('more.tji', PLAN['more.tji'].replace('1d', '7d'));
		p.doc.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() => expect(d.texts()['more.tji']).toContain('effort 7d'));
	});

	it('Reconnect asks for access first and says when it is still refused', async () => {
		const r = await syncRig(PLAN, 'github');
		const d = await r.device();
		opened.push(d);
		r.gh!.gh.expireToken('SECRET-test-token-7f3a9c');
		expect((await d.c.sync()).kind).toBe('needs-access');
		expect(await d.c.reconnect()).toMatchObject({ kind: 'needs-access' });
		expect(d.c.status.kind).toBe('needs-access');
	});
});
