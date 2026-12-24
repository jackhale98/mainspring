// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The table of the Costs view: one tab stop, up and down between rows, right and left open and close, and a
// long one mounts only the rows in view.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CostsRow } from '../../lib/costs/table';
import CostsTable from './CostsTable.svelte';

const row = (id: string, level: number, more: Partial<CostsRow> = {}): CostsRow => ({
	id,
	name: id.toUpperCase(),
	level,
	cells: ['€1'],
	...more,
});
const ROWS = [
	row('a', 1),
	row('b', 1, { expandable: true, expanded: true }),
	row('b.c', 2),
	row('gone', 1, { fixed: true }),
];

let shown: ReturnType<typeof mount> | null = null;
function table(rows: readonly CostsRow[], scrolled = 0) {
	const onopen = vi.fn();
	const ontoggle = vi.fn();
	shown = mount(CostsTable, {
		target: document.body,
		props: {
			label: 'Costs: Tasks',
			head: 'Task',
			columns: ['At completion'],
			rows,
			tree: true,
			rowHeight: 40,
			viewport: 400,
			scrolled,
			onopen,
			ontoggle,
			onreveal: () => undefined,
		},
	});
	flushSync();
	return { onopen, ontoggle };
}
const button = (name: string): HTMLButtonElement =>
	[...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
async function key(name: string): Promise<void> {
	document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
	await tick();
}

beforeAll(() => {
	// jsdom has no CSS.escape.
	(globalThis as { CSS?: unknown }).CSS ??= { escape: (s: string) => s.replace(/\./g, '\\.') };
});
afterEach(() => {
	if (shown) void unmount(shown);
	shown = null;
	document.body.innerHTML = '';
});

describe('CostsTable', () => {
	it('is one tab stop, and the keys move, open and close', async () => {
		const { onopen, ontoggle } = table(ROWS);
		expect(document.querySelectorAll('[data-stop][tabindex="0"]')).toHaveLength(1);
		button('A').focus();
		await key('ArrowDown');
		expect(document.activeElement?.textContent).toBe('B');
		await key('ArrowLeft');
		await key('ArrowRight');
		expect(ontoggle.mock.calls).toEqual([['b']]);
		await key('ArrowDown');
		await key('ArrowLeft');
		expect(document.activeElement?.textContent).toBe('B');
		// A row that is not in the plan any more has nothing to open.
		await key('End');
		expect(document.activeElement?.textContent).toBe('B.C');
		(document.activeElement as HTMLButtonElement).click();
		expect(onopen).toHaveBeenCalledWith('b.c');
	});

	it('mounts only the rows in view of a long table', () => {
		const long = Array.from({ length: 500 }, (_, i) => row(`t${i}`, 1));
		table(long, 4000);
		const rows = document.querySelectorAll('tbody tr[data-row]');
		expect(rows.length).toBeLessThan(60);
		expect(document.querySelector('[data-row="t100"]')).not.toBeNull();
		expect(document.querySelector('[data-row="t100"]')!.getAttribute('aria-rowindex')).toBe('102');
		expect(document.querySelector('table')!.getAttribute('aria-rowcount')).toBe('501');
	});
});
