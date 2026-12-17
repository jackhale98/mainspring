// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The outline tree keeps where the person was across an unmount (a phone drops the Plan tab's tree
// while another tab shows): its scroll and its selected row go to the owner's `view` and come back.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildOutline, newOutlineView } from '../lib/state/outline';
import { buildIndex } from '../lib/tjp/index';
import { inline } from '../lib/tjp/index/testing';
import OutlineTree from './OutlineTree.svelte';

const PLAN = `project p "P" 2026-01-05 +30d
task a "A"
task b "B"
task c "C"
`;

function nodes() {
	const ws = inline({ 'plan.tjp': PLAN });
	const snap = ws.snapshot();
	const outline = buildOutline(
		buildIndex(snap),
		(r) => snap.files.get(r.file)?.text.sliceString(r.from, r.to) ?? null,
	);
	return outline.tasks;
}

beforeAll(() => {
	// jsdom has no CSS.escape and no ResizeObserver (the size bindings use one).
	(globalThis as { CSS?: unknown }).CSS ??= {
		escape: (s: string) => s.replace(/([^\w-])/g, '\\$1'),
	};
	// ...and no layout: a row is 36 px high.
	Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
		configurable: true,
		get: () => 36,
	});
	(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	};
});

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
});

function show(
	view = newOutlineView(),
	onselect = vi.fn(),
	onreveal?: (n: unknown) => void,
	selected?: { key: string | null },
) {
	const target = document.createElement('div');
	document.body.append(target);
	mounted.push(
		mount(OutlineTree, {
			target,
			props: {
				label: 'Tasks',
				nodes: nodes(),
				collapsed: new Set<string>(),
				errors: new Map(),
				emptyText: 'none',
				ontoggle: () => undefined,
				onselect,
				onreveal,
				view,
				get selected() {
					return selected?.key;
				},
			},
		}),
	);
	flushSync();
	return { target, view, onselect };
}

describe('OutlineTree view', () => {
	it('puts back the scroll and the selected row it was left with', async () => {
		const { target } = show({ top: 90, selected: 'task:b', focus: 'task:b' });
		await tick();
		expect(target.querySelector<HTMLElement>('.scroller')?.scrollTop).toBe(90);
		const selected = target.querySelectorAll('[role="treeitem"][aria-selected="true"]');
		expect(selected).toHaveLength(1);
		expect(selected[0]?.getAttribute('data-key')).toBe('task:b');
	});

	it('writes what the person does to the view, for the next mount', async () => {
		const { target, view, onselect } = show();
		const scroller = target.querySelector<HTMLElement>('.scroller');
		if (scroller) {
			scroller.scrollTop = 40;
			scroller.dispatchEvent(new Event('scroll'));
		}
		target.querySelector<HTMLElement>('[data-key="task:c"]')?.click();
		await tick();
		expect(view).toEqual({ top: 40, selected: 'task:c', focus: 'task:c' });
		expect(onselect).toHaveBeenCalledOnce();
	});

	it('starts at the top with nothing selected when it has no view', () => {
		const { target } = show();
		expect(target.querySelector<HTMLElement>('.scroller')?.scrollTop).toBe(0);
		expect(target.querySelectorAll('[aria-selected="true"]')).toHaveLength(0);
	});
});

describe('OutlineTree with a separate "Show in text" (the phone Plan tab)', () => {
	const reveal = (target: HTMLElement) =>
		target.querySelectorAll<HTMLButtonElement>('button.reveal');

	it('has no button until a row is selected, then one on that row only', async () => {
		const { target } = show(newOutlineView(), vi.fn(), vi.fn());
		expect(reveal(target)).toHaveLength(0);
		target.querySelector<HTMLElement>('[data-key="task:b"]')?.click();
		await tick();
		const buttons = reveal(target);
		expect(buttons).toHaveLength(1);
		expect(buttons[0]?.closest('[role="treeitem"]')?.getAttribute('data-key')).toBe('task:b');
		expect(buttons[0]?.getAttribute('aria-label')).toBe('Show in text');
	});

	it('a tap only selects; the button alone reveals', async () => {
		const onselect = vi.fn();
		const onreveal = vi.fn();
		const { target } = show(newOutlineView(), onselect, onreveal);
		target.querySelector<HTMLElement>('[data-key="task:b"]')?.click();
		await tick();
		expect(onselect).toHaveBeenCalledOnce();
		expect(onreveal).not.toHaveBeenCalled();
		reveal(target)[0]?.click();
		expect(onreveal).toHaveBeenCalledOnce();
		expect(onselect).toHaveBeenCalledOnce();
	});

	it("a key on the button is the button's, not the row's", async () => {
		const onselect = vi.fn();
		const { target } = show(newOutlineView(), onselect, vi.fn());
		target.querySelector<HTMLElement>('[data-key="task:b"]')?.click();
		await tick();
		const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
		reveal(target)[0]?.dispatchEvent(ev);
		expect(ev.defaultPrevented).toBe(false);
		expect(onselect).toHaveBeenCalledOnce();
	});

	it("the selected row keeps its own name: the button's is not part of it", async () => {
		const { target } = show(newOutlineView(), vi.fn(), vi.fn());
		const row = target.querySelector<HTMLElement>('[data-key="task:b"]');
		row?.click();
		await tick();
		const ids = row?.getAttribute('aria-labelledby')?.split(' ') ?? [];
		expect(ids.length).toBeGreaterThan(0);
		const name = ids.map((id) => document.getElementById(id)?.textContent?.trim()).join(' ');
		expect(name).toContain('B');
		expect(name).not.toMatch(/Show in text/);
		// The other rows are named by their content, as before.
		expect(target.querySelector('[data-key="task:a"]')?.hasAttribute('aria-labelledby')).toBe(
			false,
		);
	});

	it("follows the app's selection while shown, with the button and the tab order", async () => {
		const sel = $state({ key: 'task:a' as string | null });
		const { target } = show(newOutlineView(), vi.fn(), vi.fn(), sel);
		await tick();
		const selectedKeys = () =>
			[...target.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((e) =>
				e.getAttribute('data-key'),
			);
		expect(selectedKeys()).toEqual(['task:a']);
		sel.key = 'task:c';
		flushSync();
		expect(selectedKeys()).toEqual(['task:c']);
		expect(reveal(target)).toHaveLength(1);
		// Not focused in the tree: the button is not a second tab stop.
		expect(reveal(target)[0]?.getAttribute('tabindex')).toBe('-1');
	});

	it('without onreveal (outline drawer, sidebar) there is no button', async () => {
		const { target } = show();
		target.querySelector<HTMLElement>('[data-key="task:b"]')?.click();
		await tick();
		expect(reveal(target)).toHaveLength(0);
	});
});
