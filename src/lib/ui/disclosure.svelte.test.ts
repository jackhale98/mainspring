// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
import { flushSync } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { afterEach, expect, it } from 'vitest';
import { disclosure } from './disclosure.svelte';

let stop: (() => void) | null = null;
afterEach(() => stop?.());

/** Two rows whose owner keeps the open ones in a set, as the details do. */
function rows() {
	const open = new SvelteSet<string>();
	const row = (key: string): HTMLDetailsElement => {
		const el = document.createElement('details');
		$effect(
			() =>
				disclosure(
					() => open.has(key),
					(on) => void (on ? open.add(key) : open.delete(key)),
				)(el) as () => void,
		);
		return el;
	};
	let all!: { a: HTMLDetailsElement; b: HTMLDetailsElement };
	stop = $effect.root(() => {
		all = { a: row('a'), b: row('b') };
	});
	flushSync();
	return { open, ...all };
}

it('keeps a row open that was tapped while another one was opening', () => {
	const { open, a, b } = rows();
	a.open = true;
	b.open = true; // before the browser has told of the first
	a.dispatchEvent(new Event('toggle'));
	flushSync();
	expect([a.open, b.open]).toEqual([true, true]);
	b.dispatchEvent(new Event('toggle'));
	expect([...open]).toEqual(['a', 'b']);
});

it('follows its owner', () => {
	const { open, a } = rows();
	open.add('a');
	flushSync();
	expect(a.open).toBe(true);
	open.clear();
	flushSync();
	expect(a.open).toBe(false);
});
