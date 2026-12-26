// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
import { flushSync, mount, unmount, type Component } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Icon from '../Icon.svelte';
import LazyMount from './LazyMount.svelte';

let piece: Record<string, unknown> | null = null;
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
	vi.useRealTimers();
	if (piece) await unmount(piece);
	piece = null;
	document.body.innerHTML = '';
});

/** A piece whose code fails to load the first `failures` times. */
function setup(failures: number, onfail?: (props: { when: boolean }) => void) {
	let left = failures;
	const load = vi.fn(() =>
		left-- > 0
			? Promise.reject(new Error('no connection'))
			: Promise.resolve({ default: Icon as unknown as Component }),
	);
	const props = $state({
		when: false,
		load,
		props: { name: 'close', size: 16 },
		onfail: vi.fn(() => onfail?.(props)),
	});
	piece = mount(LazyMount, { target: document.body, props });
	flushSync();
	const pass = async (ms: number): Promise<void> => {
		await vi.advanceTimersByTimeAsync(ms);
		flushSync();
	};
	return { props, load, pass, there: () => document.querySelector('svg') !== null };
}

it('loads nothing until it is wanted, and then once', async () => {
	const { props, load, pass, there } = setup(0);
	expect(load).not.toHaveBeenCalled();
	props.when = true;
	await pass(0);
	expect(there()).toBe(true);
	props.when = false;
	await pass(0);
	props.when = true;
	await pass(60_000);
	expect(load).toHaveBeenCalledTimes(1);
});

it('tries again by itself while it is still wanted, and says so once', async () => {
	const { props, load, pass, there } = setup(2);
	props.when = true;
	await pass(0);
	expect([there(), props.onfail.mock.calls.length]).toEqual([false, 1]);
	await pass(1000);
	expect([there(), load.mock.calls.length]).toEqual([false, 2]);
	await pass(2000);
	expect([there(), load.mock.calls.length, props.onfail.mock.calls.length]).toEqual([true, 3, 1]);
});

it('leaves it at that when its owner takes the wish back, and begins anew the next time', async () => {
	const { props, load, pass, there } = setup(2, (p) => {
		p.when = false;
	});
	for (const n of [1, 2]) {
		props.when = true;
		await pass(0);
		await pass(60_000);
		expect([there(), load.mock.calls.length, props.onfail.mock.calls.length]).toEqual([
			false,
			n,
			n,
		]);
	}
	props.when = true;
	await pass(0);
	expect(there()).toBe(true);
});
