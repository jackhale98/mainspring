// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Lets the frame after a drop paint before the edit runs (phase-2.md 7.3): a drop sets its preview
 * mark at once, and the dispatcher starts planning only after the next animation frame and one
 * more task, so the pointer-up task holds nothing but the mark (no 100 ms frame at 4x CPU).
 * Without `requestAnimationFrame` (a test, a worker) it is the task alone.
 */
import type { KeyTimers } from '../tjp/cm/android-key';

export function afterPaint(timers: KeyTimers): Promise<void> {
	return new Promise((resolve) => {
		const go = (): void => void timers.setTimeout(resolve, 0);
		if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go);
		else go();
	});
}

/** What `afterFirstPaint` reads of `performance`. */
export type PaintTimeline = Pick<Performance, 'getEntriesByName'>;

/**
 * Resolves once the page has had its first contentful paint: at once when it already has (a
 * reload paints the static shell before the app starts), else as `afterPaint`. A lazy chunk that
 * must never delay the first paint waits for this (the schedule cache, phase-4.md 35 A10, which
 * `js-sizes.mjs` checks against the same entry): the next frame can come long after a reload's
 * first paint while the app renders, more than the cache's 500 ms on WebKit.
 */
export function afterFirstPaint(
	timers: KeyTimers,
	perf: PaintTimeline | undefined = globalThis.performance,
): Promise<void> {
	if ((perf?.getEntriesByName?.('first-contentful-paint').length ?? 0) > 0) {
		return Promise.resolve();
	}
	return afterPaint(timers);
}
