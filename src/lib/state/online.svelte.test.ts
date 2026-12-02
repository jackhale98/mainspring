// SPDX-License-Identifier: GPL-2.0-or-later
// Whether the device is online (online.svelte.ts; phase-4.md 11.1; T15): what the browser says at
// the start, then its `online` and `offline` events, until disposed.
import { describe, expect, it } from 'vitest';
import { Online } from './online.svelte';

function fakeWindow(onLine: boolean) {
	const target = new EventTarget();
	return Object.assign(target, { navigator: { onLine } }) as unknown as Pick<
		Window,
		'addEventListener' | 'removeEventListener' | 'navigator'
	> &
		EventTarget;
}

describe('Online', () => {
	it('starts with what the browser says and follows its events', () => {
		const w = fakeWindow(false);
		const o = new Online(w);
		expect(o.value).toBe(false);
		w.dispatchEvent(new Event('online'));
		expect(o.value).toBe(true);
		w.dispatchEvent(new Event('offline'));
		expect(o.value).toBe(false);
	});

	it('stops listening when disposed', () => {
		const w = fakeWindow(true);
		const o = new Online(w);
		o.dispose();
		w.dispatchEvent(new Event('offline'));
		expect(o.value).toBe(true);
	});
});
