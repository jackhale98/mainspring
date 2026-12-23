// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The plan chooser (PlanChooser.svelte, PlanChooserList.svelte; phase-4.md 7.2, 11.1, 25): the
// buttons it offers follow what the browser can do, and each file button opens its picker or its
// hidden input from inside its own click handler, with nothing awaited first (a user gesture on iOS).
// The keyboard (arrows, Escape, the focus back on the chip) is the end-to-end spec's: jsdom has no popover.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../lib/state/app.svelte';
import { chooserStrings as C } from '../../lib/strings-chooser';
import PlanChooser from './PlanChooser.svelte';

const mounted: Array<ReturnType<typeof mount>> = [];

beforeEach(() => {
	// jsdom has no popover API: the Popover primitive asks the element whether it is open, and shows it.
	vi.stubGlobal('HTMLElement', HTMLElement);
	// Nor `webkitdirectory`, which the chooser sets on its directory input and reads to offer the import.
	Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', {
		configurable: true,
		writable: true,
		value: false,
	});
	Object.assign(HTMLElement.prototype, {
		showPopover: () => undefined,
		hidePopover: () => undefined,
	});
	vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (this: Element, s) {
		return s === ':popover-open' ? false : Element.prototype.matches.call(this, s);
	});
});
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function setup(
	o: {
		folderPicker?: boolean;
		filesLoad?: string;
		planLocation?: object;
		readOnly?: boolean;
	} = {},
) {
	if (o.folderPicker) vi.stubGlobal('showDirectoryPicker', () => undefined);
	const app = {
		planKey: 'one',
		planLabel: 'One',
		newPlanOpen: false,
		samples: [
			{ id: 'one', label: 'One' },
			{ id: 'two', label: 'Two' },
		],
		keeping: {
			plans: [
				{
					id: 'w1',
					name: 'Mine',
					from: { opened: true },
					location: { kind: 'folder', handle: 'h', name: 'acme' },
				},
			],
			refresh: vi.fn(),
		},
		filesLoad: o.filesLoad ?? 'ready',
		readOnly: o.readOnly ?? false,
		planLocation: o.planLocation ?? { kind: 'browser' },
		warmFiles: vi.fn(async () => undefined),
		openStored: vi.fn(async () => true),
		openSample: vi.fn(async () => true),
		openFolder: vi.fn(async () => true),
		openFiles: vi.fn(async () => true),
		saveToFolder: vi.fn(async () => null),
		exportPlan: vi.fn(async () => undefined),
	};
	const panel = $state({ open: true, ready: false });
	const target = document.createElement('div');
	document.body.append(target);
	mounted.push(
		mount(PlanChooser, {
			target,
			props: { app: app as unknown as AppState, sheet: false, id: 'chooser', panel },
		}),
	);
	flushSync();
	const button = (action: string): HTMLButtonElement => {
		const b = document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
		if (!b) throw new Error(`no ${action} button`);
		return b;
	};
	return { app, panel, button };
}

describe('the plan chooser', () => {
	it('lists the plans kept here, then the samples, and marks the open plan', () => {
		const { app } = setup();
		const rows = [...document.querySelectorAll<HTMLElement>('[data-plan]')];
		expect(rows.map((r) => r.dataset['plan'])).toEqual(['ws:w1', 'one', 'two']);
		expect(rows[0]?.textContent).toContain(C.where.folder('acme'));
		expect(rows[1]?.getAttribute('aria-current')).toBe('true');
		expect(rows[0]?.getAttribute('aria-current')).toBeNull();
		expect(app.warmFiles).toHaveBeenCalled();
		expect(app.keeping.refresh).toHaveBeenCalled();
	});

	it('offers Open files and Export without a folder picker, and the folder buttons with one', () => {
		const without = setup();
		expect(document.querySelector('[data-action="open-folder"]')).toBeNull();
		expect(document.querySelector('[data-action="save-to"]')).toBeNull();
		expect(without.button('open-files').textContent).toContain(C.actions['open-files'].label);
		expect(without.button('export')).toBeTruthy();
		for (const m of mounted.splice(0)) void unmount(m);
		document.body.innerHTML = '';
		setup({ folderPicker: true });
		expect(document.querySelector('[data-action="open-folder"]')).not.toBeNull();
		expect(document.querySelector('[data-action="save-to"]')).not.toBeNull();
	});

	it('Open files clicks its hidden input inside the click handler, then closes', () => {
		const { panel, button } = setup();
		const input = document.querySelector<HTMLInputElement>('[data-testid="plan-open-files-input"]');
		expect(input?.multiple).toBe(true);
		expect(input?.accept).toBe('.tjp,.tji,.xml,.mpp,.mpt');
		const clicked = vi.fn();
		input?.addEventListener('click', clicked);
		// `click()` returns after its handler has run: the input was clicked on the way, not later.
		button('open-files').click();
		expect(clicked).toHaveBeenCalledTimes(1);
		expect(panel.open).toBe(false);
	});

	it('Import folder clicks the directory input, and Open folder starts the picker at once', () => {
		const { app, button } = setup({ folderPicker: true });
		const folder = document.querySelector<HTMLInputElement>(
			'[data-testid="plan-import-folder-input"]',
		);
		expect(folder?.webkitdirectory).toBe(true);
		const clicked = vi.fn();
		folder?.addEventListener('click', clicked);
		button('import-folder').click();
		expect(clicked).toHaveBeenCalledTimes(1);
		button('open-folder').click();
		expect(app.openFolder).toHaveBeenCalledTimes(1);
		button('save-to').click();
		expect(app.saveToFolder).toHaveBeenCalledTimes(1);
		button('export').click();
		expect(app.exportPlan).toHaveBeenCalledTimes(1);
	});

	it('gives the chosen files to the app, and nothing when none were chosen', () => {
		const { app } = setup();
		const input = document.querySelector<HTMLInputElement>('[data-testid="plan-open-files-input"]');
		const file = new File(['x'], 'plan.tjp');
		Object.defineProperty(input, 'files', { value: [file], configurable: true });
		input?.dispatchEvent(new Event('change', { bubbles: true }));
		expect(app.openFiles).toHaveBeenCalledWith([file]);
		Object.defineProperty(input, 'files', { value: [], configurable: true });
		input?.dispatchEvent(new Event('change', { bubbles: true }));
		expect(app.openFiles).toHaveBeenCalledTimes(1);
	});

	it('opens a plan, closes, and leaves the open plan alone', () => {
		const { app, panel } = setup();
		document.querySelector<HTMLButtonElement>('[data-plan="two"]')?.click();
		expect(app.openSample).toHaveBeenCalledWith('two');
		expect(panel.open).toBe(false);
		panel.open = true;
		document.querySelector<HTMLButtonElement>('[data-plan="ws:w1"]')?.click();
		expect(app.openStored).toHaveBeenCalledWith('w1');
		document.querySelector<HTMLButtonElement>('[data-plan="one"]')?.click();
		expect(app.openSample).toHaveBeenCalledTimes(1);
	});

	it('New plan… opens the New plan sheet', () => {
		const { app, button } = setup();
		button('new-plan').click();
		expect(app.newPlanOpen).toBe(true);
	});

	it('does not offer Save to folder for a plan in a folder or read-only, but still Open folder', () => {
		setup({ folderPicker: true, planLocation: { kind: 'folder', handle: 'h', name: 'acme' } });
		expect(document.querySelector('[data-action="save-to"]')).toBeNull();
		expect(document.querySelector('[data-action="open-folder"]')).not.toBeNull();
		for (const m of mounted.splice(0)) void unmount(m);
		document.body.innerHTML = '';
		setup({ folderPicker: true, readOnly: true });
		expect(document.querySelector('[data-action="save-to"]')).toBeNull();
	});

	it('holds the buttons that need a lazy part until it is loaded, and says why', () => {
		const { app, button } = setup({ folderPicker: true, filesLoad: 'loading' });
		for (const a of ['open-folder', 'save-to', 'export']) {
			expect(button(a).getAttribute('aria-disabled')).toBe('true');
			expect(button(a).textContent).toContain(C.preparing);
			button(a).click();
		}
		// A tap on a waiting button starts no picker; it asks for the part again.
		expect(app.openFolder).not.toHaveBeenCalled();
		expect(app.saveToFolder).not.toHaveBeenCalled();
		expect(app.exportPlan).not.toHaveBeenCalled();
		expect(app.warmFiles).toHaveBeenCalled();
		// The two inputs need nothing: the picker is the input's own.
		expect(button('open-files').getAttribute('aria-disabled')).toBeNull();
		expect(button('import-folder').getAttribute('aria-disabled')).toBeNull();
	});

	it('says when the lazy part could not load', () => {
		const { button } = setup({ folderPicker: true, filesLoad: 'failed' });
		expect(button('export').textContent).toContain(C.prepareFailed);
	});
});
