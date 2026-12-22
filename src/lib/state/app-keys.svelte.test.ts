// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('appKeys', () => {
	beforeEach(() => {
		localStorage.clear();
		vi.resetModules();
	});

	it('names a command’s keys for a tooltip, and nothing while the letters are off', async () => {
		const { appKeys } = await import('./app-keys.svelte');
		expect(appKeys.hint('workload')).toBe(' (G then L)');
		expect(appKeys.hint('add')).toBe(' (N)');
		appKeys.phone = true;
		expect(appKeys.hint('add')).toBe('');
		appKeys.phone = false;
		appKeys.on = false;
		expect(appKeys.hint('add')).toBe('');
	});

	it('keeps the switch in the browser', async () => {
		(await import('./app-keys.svelte')).appKeys.on = false;
		vi.resetModules();
		expect((await import('./app-keys.svelte')).appKeys.on).toBe(false);
	});
});
