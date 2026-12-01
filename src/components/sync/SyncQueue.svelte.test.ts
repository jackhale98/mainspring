// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The queue of commits waiting to be sent (SyncQueue.svelte; phase-4.md 8.1 #6, 11.1): each row, and
// discarding, which asks first with the safe answer focused and offers Export.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../lib/state/app.svelte';
import SyncQueue from './SyncQueue.svelte';

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
});

function setup(n = 2) {
	const discardQueued = vi.fn(() => Promise.resolve());
	const exportPlan = vi.fn(() => Promise.resolve());
	const app = $state({
		filesLoad: 'ready',
		exportPlan,
		warmFiles: () => Promise.resolve(),
		sync: {
			queue: Array.from({ length: n }, (_, i) => ({
				id: `w${i}`,
				createdAt: Date.now(),
				message: `Commit ${i}\n\nbody`,
				changed: new Set(['plan.tjp']),
			})),
			discardQueued,
		},
	});
	const target = document.createElement('div');
	document.body.append(target);
	const notes: string[] = [];
	mounted.push(
		mount(SyncQueue, {
			target,
			props: {
				app: app as unknown as AppState,
				onnote: (t: string) => notes.push(t),
				onempty: () => undefined,
			},
		}),
	);
	flushSync();
	return { target, discardQueued, exportPlan, notes };
}

const button = (root: HTMLElement, name: RegExp) =>
	[...root.querySelectorAll('button')].find((b) =>
		name.test((b.getAttribute('aria-label') ?? '') + b.textContent),
	);

describe('the queue list', () => {
	it('lists each queued commit by its first line, oldest first', () => {
		const { target } = setup();
		const rows = [...target.querySelectorAll('[data-testid="queue-item"]')];
		expect(rows).toHaveLength(2);
		expect(rows[0]?.textContent).toContain('Commit 0');
		expect(rows[0]?.textContent).not.toContain('body');
		expect(rows[1]?.textContent).toContain('Commit 1');
	});

	it('draws nothing for an empty queue', () => {
		const { target } = setup(0);
		expect(target.querySelector('[data-testid="sync-queue"]')).toBeNull();
	});

	it('names each Discard by its commit, for a screen reader', () => {
		const { target } = setup();
		expect(button(target, /Discard the queued commit “Commit 1”/)).toBeDefined();
	});
});

describe('discarding', () => {
	it('asks first, offers Export and Keep, and discards nothing until agreed', () => {
		const { target, discardQueued } = setup();
		button(target, /Commit 0/)!.click();
		flushSync();
		const ask = target.querySelector('[data-testid="queue-ask"]')!;
		expect(ask.textContent).toContain('Discard this queued commit?');
		expect(button(ask as HTMLElement, /Export plan files/)).toBeDefined();
		expect(document.activeElement?.textContent).toBe('Keep it');
		button(ask as HTMLElement, /Keep it/)!.click();
		flushSync();
		expect(target.querySelector('[data-testid="queue-ask"]')).toBeNull();
		expect(discardQueued).not.toHaveBeenCalled();
	});

	it('discards the commit that was asked about, and says so', async () => {
		const { target, discardQueued, notes } = setup();
		button(target, /Commit 1/)!.click();
		flushSync();
		button(
			target.querySelector('[data-testid="queue-ask"]') as HTMLElement,
			/Discard commit/,
		)!.click();
		await vi.waitFor(() => expect(discardQueued).toHaveBeenCalledWith('w1'));
		await vi.waitFor(() => expect(notes).toEqual(['Discarded the queued commit.']));
	});

	it('Export runs the app’s own export', () => {
		const { target, exportPlan } = setup();
		button(target, /Commit 0/)!.click();
		flushSync();
		button(
			target.querySelector('[data-testid="queue-ask"]') as HTMLElement,
			/Export plan files/,
		)!.click();
		expect(exportPlan).toHaveBeenCalledTimes(1);
	});
});
