// SPDX-License-Identifier: GPL-2.0-or-later
// @vitest-environment jsdom
// The month's edge auto-scroll during a drag (calendar-gestures.svelte.ts): a drag that begins
// inside the bottom band and moves away from the edge does not scroll the month; one that goes
// toward the edge does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOSCROLL_ARM_PX } from '../../lib/gesture/autoscroll';
import { fakeScroller, pointerEvent, type PointerInit } from '../../lib/gesture/dom-testing';
import { CalendarGestures, type CalendarHost } from './calendar-gestures.svelte';

/** The month's box is y 100 to 500: the bottom band is 452 to 500. */
function rig() {
	const scroller = fakeScroller({ top: 100, width: 300, height: 400, contentHeight: 1200 });
	const day = document.createElement('div');
	day.dataset['day'] = '3';
	scroller.append(day);
	document.body.append(scroller);
	document.elementFromPoint = () => day;
	const host: CalendarHost = {
		mode: () => 'select',
		scroller: () => scroller,
		valid: () => true,
		tap: vi.fn(),
		drop: vi.fn(),
		open: vi.fn(),
		announce: vi.fn(),
		label: () => 'day',
	};
	const gestures = new CalendarGestures(host);
	const stop = gestures.attach(scroller);
	const send = (name: string, y: number): void =>
		void scroller.dispatchEvent(pointerEvent(name, { x: 50, y }));
	/** Any pointer's event at (50, y). */
	const as = (name: string, y: number, init: Omit<PointerInit, 'x' | 'y'>): void =>
		void scroller.dispatchEvent(pointerEvent(name, { x: 50, y, ...init }));
	/** Touch `id` waits out the long-press, then moves from the band (y 488) up to y 420. */
	const longPressAndAway = (id: number): void => {
		vi.advanceTimersByTime(400);
		for (let y = 488; y >= 420; y -= 2) {
			as('pointermove', y, { id, type: 'touch', primary: id === 1 });
			vi.advanceTimersByTime(16);
		}
		vi.advanceTimersByTime(16 * 10);
	};
	/** A press at `from`, then the pointer to `to` in steps of 2 px, one animation frame each. */
	const drag = (from: number, to: number): void => {
		send('pointerdown', from);
		const dir = Math.sign(to - from);
		for (let y = from + 2 * dir; dir * (to - y) >= 0; y += 2 * dir) {
			send('pointermove', y);
			vi.advanceTimersByTime(16);
		}
		// The pointer stays where it is for a few frames.
		vi.advanceTimersByTime(16 * 10);
	};
	return { scroller, drag, send, as, longPressAndAway, stop };
}

describe('the month auto-scroll', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('scrolls when the drag goes into the bottom band from the middle', () => {
		const { scroller, drag, stop } = rig();
		drag(300, 490);
		expect(scroller.scrollTop).toBeGreaterThan(0);
		stop();
	});

	it('does not scroll toward the edge for a drag that began in the band and moves away from it', () => {
		const { scroller, drag, stop } = rig();
		drag(490, 420);
		expect(scroller.scrollTop).toBe(0);
		stop();
	});

	it('scrolls once a drag that began in the band goes toward the edge by the arming distance', () => {
		const { scroller, drag, stop } = rig();
		drag(480, 480 + AUTOSCROLL_ARM_PX + 6);
		expect(scroller.scrollTop).toBeGreaterThan(0);
		stop();
	});

	it('holds again in the next drag', () => {
		const { scroller, drag, send, stop } = rig();
		drag(300, 490);
		send('pointerup', 490);
		const after = scroller.scrollTop;
		scroller.scrollTop = 0;
		drag(490, 420);
		expect(after).toBeGreaterThan(0);
		expect(scroller.scrollTop).toBe(0);
		stop();
	});

	it("holds by the dragging finger's press after a cancelled touch with another finger down", () => {
		const { scroller, as, longPressAndAway, stop } = rig();
		// Finger 1 (the DOM's primary) presses mid-month, finger 2 joins and finger 1 is cancelled:
		// the machine forgets both. Finger 3 then presses in the band and is not DOM-primary.
		as('pointerdown', 300, { id: 1, type: 'touch' });
		as('pointerdown', 200, { id: 2, type: 'touch', primary: false });
		as('pointercancel', 300, { id: 1, type: 'touch', buttons: 0 });
		as('pointerdown', 490, { id: 3, type: 'touch', primary: false });
		longPressAndAway(3);
		expect(scroller.scrollTop).toBe(0);
		stop();
	});

	it("holds by the touch's press when a mouse presses between the touch press and its long-press", () => {
		const { scroller, as, longPressAndAway, stop } = rig();
		as('pointerdown', 490, { id: 1, type: 'touch' });
		vi.advanceTimersByTime(100);
		as('pointerdown', 300, { id: 2, type: 'mouse' });
		as('pointerup', 300, { id: 2, type: 'mouse' });
		longPressAndAway(1);
		expect(scroller.scrollTop).toBe(0);
		stop();
	});
});
