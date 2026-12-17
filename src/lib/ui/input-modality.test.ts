// SPDX-License-Identifier: GPL-2.0-or-later
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { INPUT_ATTR, isNavKey, trackInputModality } from './input-modality';

const root = (): HTMLElement => document.documentElement;
const press = (): boolean =>
	document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
const key = (k: string): boolean =>
	document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

let stop: (() => void) | null = null;
afterEach(() => {
	stop?.();
	stop = null;
});

describe('trackInputModality', () => {
	it('marks a pointer press, and a navigation key brings the keyboard back', () => {
		stop = trackInputModality(document);
		expect(root().hasAttribute(INPUT_ATTR)).toBe(false);
		press();
		expect(root().getAttribute(INPUT_ATTR)).toBe('pointer');
		key('Tab');
		expect(root().getAttribute(INPUT_ATTR)).toBe('key');
	});

	it('typing a letter keeps the pointer mode', () => {
		stop = trackInputModality(document);
		press();
		key('a');
		key('Shift');
		expect(root().getAttribute(INPUT_ATTR)).toBe('pointer');
	});

	it('sees a press that a handler stops (capture)', () => {
		stop = trackInputModality(document);
		const halt = (e: Event): void => e.stopPropagation();
		document.body.addEventListener('pointerdown', halt);
		try {
			press();
			expect(root().getAttribute(INPUT_ATTR)).toBe('pointer');
		} finally {
			document.body.removeEventListener('pointerdown', halt);
		}
	});

	it('stops listening and clears the mark', () => {
		const off = trackInputModality(document);
		press();
		off();
		expect(root().hasAttribute(INPUT_ATTR)).toBe(false);
		press();
		expect(root().hasAttribute(INPUT_ATTR)).toBe(false);
	});

	it('the navigation keys', () => {
		for (const k of ['Tab', 'Enter', ' ', 'Escape', 'ArrowDown', 'Home', 'PageUp', 'F6']) {
			expect(isNavKey({ key: k })).toBe(true);
		}
		for (const k of ['a', 'Shift', 'Meta', 'Backspace']) expect(isNavKey({ key: k })).toBe(false);
	});
});
