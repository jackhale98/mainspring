// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// A row that a tap has just opened stays open: the browser opens a <details> at the tap and says so with
// `toggle` a task later, and what is drawn in between must not write the old state back.
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import DetailRow from './DetailRow.svelte';

let row: Record<string, unknown> | null = null;
afterEach(async () => {
	if (row) await unmount(row);
	row = null;
	document.body.innerHTML = '';
});

function setup(open: boolean) {
	const props = $state({
		label: 'Moving a task',
		value: 'Ask each time',
		name: 'move',
		open,
		onopen: vi.fn((on: boolean) => {
			props.open = on;
		}),
		children: createRawSnippet(() => ({ render: () => '<p>editor</p>' })),
	});
	row = mount(DetailRow, { target: document.body, props });
	flushSync();
	return { props, details: document.querySelector('details')! };
}

it('stays open when it is drawn again before the browser has said that it opened', () => {
	const { props, details } = setup(false);
	details.open = true; // the tap; `toggle` comes a task later
	props.value = 'Move its start';
	flushSync();
	expect(details.open).toBe(true);
	details.dispatchEvent(new Event('toggle'));
	flushSync();
	expect(props.open).toBe(true);
	expect(details.textContent).toContain('editor');
});

it('opens and closes with its owner', () => {
	const { props, details } = setup(true);
	expect(details.open).toBe(true);
	props.open = false;
	flushSync();
	expect(details.open).toBe(false);
	props.open = true;
	flushSync();
	expect(details.open).toBe(true);
});
