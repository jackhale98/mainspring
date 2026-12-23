// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The top bar's status button. On a phone its name and shape say the combined state, a pip says a new
// build is out, and the popover holds the controls (next problem, Try again, Reload) above the engine
// details. On a desktop and a tablet it says the finish day, with those controls beside it.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../lib/state/app.svelte';
import type { StatusView } from '../../lib/state/status';
import type { ThemeState } from '../../lib/state/theme.svelte';
import type { AppUpdates } from '../../lib/state/updates.svelte';
import StatusButton from './StatusButton.svelte';

const view = (over: Partial<StatusView> = {}): StatusView => ({
	kind: 'ok',
	label: 'Scheduled',
	finish: 'Jan 9',
	zone: 'UTC',
	delta: '2 days later',
	outdated: false,
	errors: 0,
	warnings: 0,
	counts: 'No scheduler problems',
	unlocated: [],
	failure: null,
	engine: null,
	...over,
});

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
});

function setup(
	status: StatusView | null,
	update: 'available' | 'current' | 'unknown' = 'current',
	phone = true,
) {
	const goToNextProblem = vi.fn(() => true);
	const retry = vi.fn();
	const reloadAsking = vi.fn(async () => true);
	const history = $state({ canUndo: true, undoLabel: 'Undo: set effort' });
	const app = $state({
		status,
		run: phone
			? null
			: {
					finish: {
						minutes: 0,
						date: '2026-01-09T17:00:00Z',
						scenario: 'plan',
						projectStart: '2026-01-01T00:00:00Z',
						timezone: 'UTC',
						delta: null,
						revision: 1,
					},
					lastGood: { result: { project: { now: '2026-01-02T00:00:00Z' } } },
				},
		engine: 'idle',
		unkept: false,
		reloadQuestion: null,
		flush: vi.fn(async () => true),
		goToNextProblem,
		retry,
		history,
		historyOpen: false,
		openSettings: vi.fn(),
		pwa: { installable: false, install: vi.fn(async () => 'accepted' as const) },
		health: { count: 12 as number | null, show: vi.fn() },
	});
	const theme = $state({ pref: 'system', set: vi.fn() });
	const updates = $state({
		status: update,
		checking: false,
		build: { id: 'a-1', builtAt: '2026-11-13T14:00:00Z' },
		checkNow: async () => update,
		reloadAsking,
	});
	const target = document.createElement('div');
	document.body.append(target);
	mounted.push(
		mount(StatusButton, {
			target,
			props: {
				app: app as unknown as AppState,
				updates: updates as unknown as AppUpdates,
				theme: phone ? (theme as unknown as ThemeState) : undefined,
				phone,
			},
		}),
	);
	flushSync();
	const button = target.querySelector<HTMLButtonElement>('[data-testid="status-button"]');
	if (!button) throw new Error('no status button');
	return { target, button, app, updates, theme, history, goToNextProblem, retry, reloadAsking };
}

describe('the phone status button', () => {
	it('names the state and what it opens, with a circle when all is well', () => {
		const { button } = setup(view());
		expect(button.getAttribute('aria-label')).toBe(
			'Plan status: Scheduled. Engine and scheduler details',
		);
		expect(button.dataset['glyph']).toBe('ok');
		expect(button.querySelector('.glyph.ok')).not.toBeNull();
		expect(button.querySelector('[data-testid="update-pip"]')).toBeNull();
	});

	it('says the warnings in the name and wears the triangle', () => {
		const { button } = setup(view({ warnings: 3, counts: '3 warnings' }));
		expect(button.getAttribute('aria-label')).toBe(
			'Plan status: Scheduled, 3 warnings. Engine and scheduler details',
		);
		expect(button.querySelector('.glyph.warning')).not.toBeNull();
	});

	it('wears the diamond for errors and for a failed scheduler', () => {
		expect(
			setup(view({ kind: 'errors', errors: 1, counts: '1 error' })).button.dataset['glyph'],
		).toBe('error');
		const failed = setup(
			view({ kind: 'failed', label: 'Scheduler failed', failure: 'It stopped.' }),
		);
		expect(failed.button.dataset['glyph']).toBe('error');
		expect(failed.button.querySelector('.glyph.error')).not.toBeNull();
	});

	it('ticks the mark while the scheduler works', () => {
		const { button } = setup(view({ kind: 'scheduling', label: 'Scheduling…' }));
		expect(button.dataset['glyph']).toBe('busy');
		expect(button.querySelector('svg.mark.busy')).not.toBeNull();
	});

	it('shows a pip, and says so in the name, when a newer build is available', () => {
		const { button } = setup(view(), 'available');
		expect(button.querySelector('[data-testid="update-pip"]')).not.toBeNull();
		expect(button.getAttribute('aria-label')).toBe(
			'Plan status: Scheduled. A new version is available. Engine and scheduler details',
		);
	});

	it('is a 44 px popover trigger that exists before there is a plan', () => {
		const { button, target } = setup(null);
		expect(button.getAttribute('popovertarget')).toBe(
			target.querySelector('[popover]')?.getAttribute('id'),
		);
		// No plan yet: the name follows the engine's own state, here ready (review L1).
		expect(button.getAttribute('aria-label')).toMatch(/^Plan status: Ready\. /);
		expect(button.getAttribute('aria-label')).not.toContain('….');
	});
});

describe('the popover', () => {
	it('goes to the next problem from the counts button', () => {
		const { target, goToNextProblem } = setup(view({ warnings: 2, counts: '2 warnings' }));
		// jsdom has no popover API; the card closes itself when the jump happens.
		const hide = vi.fn();
		HTMLElement.prototype.hidePopover = hide;
		const counts = target.querySelector<HTMLButtonElement>('[data-testid="next-problem"]');
		expect(counts?.textContent).toContain('2 warnings');
		counts?.click();
		expect(goToNextProblem).toHaveBeenCalledOnce();
		expect(hide).toHaveBeenCalledOnce();
	});

	it('shows no problems as plain text, not a button', () => {
		const { target } = setup(view());
		expect(target.querySelector('[data-testid="next-problem"]')).toBeNull();
		expect(target.querySelector('[popover]')?.textContent).toContain('No scheduler problems');
	});

	it('gives a failure its reason and Try again', () => {
		const { target, retry } = setup(
			view({ kind: 'failed', label: 'Scheduler failed', failure: 'The scheduler stopped.' }),
		);
		const pop = target.querySelector('[popover]');
		expect(pop?.textContent).toContain('The scheduler stopped.');
		const again = [...(pop?.querySelectorAll('button') ?? [])].find(
			(b) => b.textContent?.trim() === 'Try again',
		);
		again?.click();
		expect(retry).toHaveBeenCalledOnce();
	});

	it('lists the messages without a place, and offers New version · Reload only when one is out', async () => {
		const { target, reloadAsking } = setup(
			view({
				unlocated: [{ severity: 'warning', message: 'No tasks.', precision: 'none' } as never],
			}),
			'available',
		);
		const pop = target.querySelector('[popover]');
		expect(pop?.querySelector('details summary')?.textContent).toBe('1 message without a place');
		expect(pop?.querySelector('details')?.textContent).toContain('No tasks.');
		const reload = pop?.querySelector<HTMLButtonElement>('[data-testid="update-reload"]');
		expect(reload?.textContent?.replace(/\s+/g, ' ').trim()).toBe('New version · Reload');
		reload?.click();
		// The plan is stored first (T4 review L1), then the reload asks if anything would be lost or
		// cut short (`reloadQuestion`, ADR-0012 amendment).
		await vi.waitFor(() => expect(reloadAsking).toHaveBeenCalledWith(null));
		expect(
			setup(view(), 'current').target.querySelector('[data-testid="update-reload"]'),
		).toBeNull();
	});

	it('holds the same engine details the desktop popover has, below the status', () => {
		const { target } = setup(
			view({
				engine: {
					version: 'TaskJuggler 3.8.4',
					last: '182 ms',
					timings: [{ label: 'Scheduler total', value: '182 ms' }],
					reused: null,
					note: 'A note.',
					versions: [{ label: 'TaskJuggler', value: '3.8.4' }],
				},
			}),
		);
		const text = target.querySelector('[popover]')?.textContent ?? '';
		for (const part of ['Scheduler total', 'A note.', 'Check for updates', 'Build', 'Versions']) {
			expect(text).toContain(part);
		}
		expect(text.indexOf('Scheduled')).toBeLessThan(text.indexOf('Scheduler total'));
	});
});

describe('the popover on a phone: Settings and Install app (T17)', () => {
	it('has Settings…, which closes the card and opens the sheet', () => {
		const { target, app } = setup(view());
		const hide = vi.fn();
		HTMLElement.prototype.hidePopover = hide;
		target.querySelector<HTMLButtonElement>('[data-testid="app-settings"]')?.click();
		expect(hide).toHaveBeenCalled();
		expect(app.openSettings).toHaveBeenCalled();
	});

	it('offers Install app only while the browser keeps its prompt, and calls it inside the tap', () => {
		const { target, app } = setup(view());
		expect(target.querySelector('[data-testid="app-install"]')).toBeNull();
		app.pwa.installable = true;
		flushSync();
		const button = target.querySelector<HTMLButtonElement>('[data-testid="app-install"]');
		if (!button) throw new Error('no Install app button');
		HTMLElement.prototype.hidePopover = vi.fn();
		button.click();
		// Synchronously: nothing was awaited before the prompt.
		expect(app.pwa.install).toHaveBeenCalledTimes(1);
	});
});

describe('the popover on a phone: plan health', () => {
	it('has a "Plan health: N" row that closes the card and opens the sheet', () => {
		const { target, app } = setup(view());
		const hide = vi.fn();
		HTMLElement.prototype.hidePopover = hide;
		const row = target.querySelector<HTMLButtonElement>('[data-testid="open-health"]');
		expect(row?.textContent).toContain('Plan health: 12');
		row?.click();
		expect(hide).toHaveBeenCalled();
		expect(app.health.show).toHaveBeenCalledTimes(1);
		// Before the first report it is only the name.
		app.health.count = null;
		flushSync();
		expect(row?.textContent).toContain('Plan health');
		expect(row?.textContent).not.toContain(':');
	});
});

describe('the popover on a phone: History and Appearance', () => {
	it('has a History row that opens the sheet, and is off while there is nothing to undo', () => {
		const { target, app, history } = setup(view());
		HTMLElement.prototype.hidePopover = vi.fn();
		const row = target.querySelector<HTMLButtonElement>('[data-testid="open-history"]');
		expect(row?.textContent).toContain('Undo history');
		row?.click();
		expect(app.historyOpen).toBe(true);
		history.canUndo = false;
		flushSync();
		expect(row?.disabled).toBe(true);
	});

	it('has the theme as System, Light and Dark radios, the current one checked', () => {
		const { target, theme } = setup(view());
		const group = target.querySelector('[data-testid="appearance"]');
		expect(group?.querySelector('legend')?.textContent).toBe('Appearance');
		const radios = [...(group?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? [])];
		expect(radios.map((r) => r.value)).toEqual(['system', 'light', 'dark']);
		expect(radios.map((r) => r.checked)).toEqual([true, false, false]);
		const dark = radios[2];
		if (!dark) throw new Error('no dark radio');
		dark.checked = true;
		dark.dispatchEvent(new Event('change', { bubbles: true }));
		expect(theme.set).toHaveBeenCalledWith('dark');
	});
});

describe('on a desktop and a tablet (ADR-0025 #2)', () => {
	it('says the finish day beside the shape, without the year of the status date', () => {
		const { button } = setup(view(), 'current', false);
		expect(button.querySelector('.words')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'Finishes Jan 9',
		);
		expect(button.getAttribute('aria-label')).toMatch(/^Finishes Jan 9\. Plan status: Scheduled\./);
	});

	it('says that the day is of the last good schedule', () => {
		const { button } = setup(view({ kind: 'errors', errors: 1, outdated: true }), 'current', false);
		expect(button.querySelector('.words')?.textContent).toContain('Last good');
	});

	it('has the problems, Try again and Reload in the bar, without opening the card', () => {
		const { target, goToNextProblem, retry } = setup(
			view({ kind: 'failed', warnings: 2, counts: '2 warnings', failure: 'It stopped.' }),
			'available',
			false,
		);
		const bar = target.querySelector('.now');
		bar?.querySelector<HTMLButtonElement>('[data-testid="problem-counts"]')?.click();
		expect(goToNextProblem).toHaveBeenCalledOnce();
		expect(bar?.querySelector('[data-testid="update-reload"]')).not.toBeNull();
		[...(bar?.querySelectorAll('button') ?? [])]
			.find((b) => b.textContent?.trim() === 'Try again')
			?.click();
		expect(retry).toHaveBeenCalledOnce();
	});

	it('has nothing beside it when all is well, and no phone rows in the card', () => {
		const { target } = setup(view(), 'current', false);
		expect(target.querySelector('.now')?.childElementCount).toBe(0);
		expect(target.querySelector('[data-testid="open-health"]')).toBeNull();
		expect(target.querySelector('[data-testid="open-history"]')).toBeNull();
		expect(target.querySelector('[data-testid="appearance"]')).toBeNull();
	});
});
