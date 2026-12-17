// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The last kind of input, on the root element, so the focus ring follows the keyboard and not a
 * finger (a real iPhone's report, 2026-12-17). `:focus-visible` alone is not enough there: WebKit
 * treats focus moved by script as visible, so a sheet's `showModal()` (which focuses its first
 * button, the drag handle) and a closing sheet's return of the focus to its opener drew a ring after
 * a tap. A press of a pointer sets `data-input="pointer"`; a key that moves or acts (Tab, the
 * arrows, Enter, Space, Escape and the like) sets `data-input="key"`, and the global rule in
 * layouts/Base.astro hides the outline of `:focus-visible` only in pointer mode, outside text fields. A
 * keyboard user sees every ring: the first such key brings them back. In the first load, so small.
 */

/** The attribute on the root element, and its values. */
export const INPUT_ATTR = 'data-input';
export type InputModality = 'pointer' | 'key';

/** The keys that move the focus or act on it: typing letters into a field keeps the mode. */
const NAV_KEYS = new Set([
	'Tab',
	'Enter',
	' ',
	'Escape',
	'ArrowUp',
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
	'Home',
	'End',
	'PageUp',
	'PageDown',
	'F6',
]);

/** Whether a key press counts as keyboard navigation. */
export const isNavKey = (e: Pick<KeyboardEvent, 'key'>): boolean => NAV_KEYS.has(e.key);

/** Tracks the input modality on `doc`'s root element; returns the function that stops. */
export function trackInputModality(doc: Document): () => void {
	const root = doc.documentElement;
	const set = (m: InputModality): void => {
		if (root.getAttribute(INPUT_ATTR) !== m) root.setAttribute(INPUT_ATTR, m);
	};
	const pointer = (): void => set('pointer');
	const key = (e: KeyboardEvent): void => {
		if (isNavKey(e)) set('key');
	};
	// Capture: a handler that stops the event (a sheet's Escape, a gesture's pointerdown) must not hide it.
	doc.addEventListener('pointerdown', pointer, true);
	doc.addEventListener('keydown', key, true);
	return () => {
		doc.removeEventListener('pointerdown', pointer, true);
		doc.removeEventListener('keydown', key, true);
		root.removeAttribute(INPUT_ATTR);
	};
}

/**
 * Whether a focused element's ring shows: `:focus-visible`, and not after a pointer. For what CSS
 * cannot reach, the rings the canvas views draw for the focus (the Gantt's bar, a lane, a heat
 * cell), which follow the same rule as the CSS one in layouts/Base.astro.
 */
export function showsRing(el: Element | null): boolean {
	if (!el) return false;
	if (el.ownerDocument.documentElement.getAttribute(INPUT_ATTR) === 'pointer') return false;
	try {
		return el.matches(':focus-visible');
	} catch {
		// A browser without `:focus-visible` shows every focus.
		return true;
	}
}
