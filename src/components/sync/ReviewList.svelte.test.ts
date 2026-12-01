// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The messages of a merge that needs a look (ReviewList.svelte; phase-4.md 26): errors and warnings
// told apart by words, each with its place, and "Show in text" only where there is a place.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../lib/state/app.svelte';
import type { TjpDiagnostic } from '../../lib/tjp/diagnostics-types';
import ReviewList from './ReviewList.svelte';

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
});

const d = (over: Partial<TjpDiagnostic> = {}): TjpDiagnostic => ({
	file: 'plan.tjp',
	from: 10,
	to: 20,
	severity: 'warning',
	source: 'engine',
	messageId: 'maxend',
	message: 'The end is too late.',
	hint: null,
	scenario: null,
	precision: 'statement',
	line: 5,
	column: 3,
	revision: 1,
	stale: false,
	...over,
});

function setup(messages: TjpDiagnostic[], kind: 'errors' | 'warnings') {
	const showInText = vi.fn();
	const onshow = vi.fn();
	const app = { shell: { showInText } } as unknown as AppState;
	const target = document.createElement('div');
	document.body.append(target);
	mounted.push(mount(ReviewList, { target, props: { app, messages, kind, onshow } }));
	flushSync();
	return { target, showInText, onshow };
}

describe('the review list', () => {
	it('tells a warning from an error by its words, and shows the place', () => {
		const w = setup([d()], 'warnings');
		expect(w.target.textContent).toContain('New warnings');
		expect(w.target.textContent).toContain('Warning:');
		expect(w.target.textContent).toContain('plan.tjp, line 5');
		const e = setup([d({ severity: 'error' })], 'errors');
		expect(e.target.textContent).toContain('Errors to fix');
		expect(e.target.textContent).toContain('Error:');
	});

	it('brings the text up at the message, then lets the panel close', () => {
		const { target, showInText, onshow } = setup([d()], 'warnings');
		target.querySelector('button')!.click();
		expect(showInText).toHaveBeenCalledWith({ file: 'plan.tjp', from: 10, to: 20 });
		expect(onshow).toHaveBeenCalledTimes(1);
	});

	it('has no button for a message without a place', () => {
		const { target } = setup([d({ file: null }), d({ precision: 'none' })], 'warnings');
		expect(target.querySelectorAll('button')).toHaveLength(0);
		expect(target.querySelectorAll('[data-testid="review-message"]')).toHaveLength(2);
	});
});
