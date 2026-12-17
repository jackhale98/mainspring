// SPDX-License-Identifier: GPL-2.0-or-later
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { INPUT_ATTR, isNavKey, showsRing, trackInputModality } from './input-modality';

const root = (): HTMLElement => document.documentElement;
const press = (): boolean =>
	document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
const key = (k: string): boolean =>
	document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

/** jsdom has no focus heuristics: the element answers `matches` as the test says. */
const fake = (el: Element, matches: (q: string) => boolean): void =>
	void Object.defineProperty(el, 'matches', { value: matches, configurable: true });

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

describe("showsRing (the canvas views' focus rings)", () => {
	it('follows :focus-visible, and never after a pointer', () => {
		stop = trackInputModality(document);
		const b = document.createElement('button');
		document.body.append(b);
		try {
			expect(showsRing(null)).toBe(false);
			fake(b, (q) => q === ':focus-visible');
			key('Tab');
			expect(showsRing(b)).toBe(true);
			press();
			expect(showsRing(b)).toBe(false);
			key('ArrowDown');
			fake(b, () => false);
			expect(showsRing(b)).toBe(false);
		} finally {
			b.remove();
		}
	});

	it('a browser that does not know :focus-visible shows every focus', () => {
		const b = document.createElement('button');
		fake(b, () => {
			throw new SyntaxError('unknown pseudo-class');
		});
		expect(showsRing(b)).toBe(true);
	});
});
