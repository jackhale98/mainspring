// SPDX-License-Identifier: GPL-2.0-or-later
// @vitest-environment jsdom
// The Gantt's edge auto-scroll during a bar drag (gestures.svelte.ts): the hold uses the press of
// the pointer that is dragging, not the last press the DOM called primary. A bar is dragged by a
// finger after its long-press; the chart is x 0 to 300 and its right band is 252 to 300.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeScroller, pointerEvent, type PointerInit } from '../../lib/gesture/dom-testing';
import { GanttGestures, type GestureHost } from './gestures.svelte';

function rig() {
	const scroller = fakeScroller({
		width: 300,
		height: 400,
		contentWidth: 1200,
		contentHeight: 400,
	});
	const overlay = document.createElement('div');
	scroller.append(overlay);
	document.body.append(scroller);
	// One scheduled task whose bar is under every point; no engine, no working-time calendar.
	const row = {
		id: 't',
		name: 'T',
		textOnly: null,
		scheduled: true,
		start: 0,
		end: 6000,
		complete: 0,
	};
	const model = { rows: [row], links: [] };
	const layout = {
		metrics: { linkSlop: 4 },
		scale: { m: (x: number) => x * 10 },
		rowAt: () => 0,
		hitInto: (_row: number, out: { x: number; y: number; w: number; h: number }) => {
			Object.assign(out, { x: 0, y: 0, w: 1200, h: 400 });
			return true;
		},
		linkInto: () => false,
		rowTop: () => 0,
		avatars: new Float64Array([NaN, NaN]),
		labels: new Float64Array(0),
	};
	const host = {
		actor: { check: () => null, run: vi.fn() },
		links: { state: null, active: false, cancel: vi.fn(), begin: vi.fn() },
		assigning: () => false,
		assignTap: () => false,
		model: () => model,
		layout: () => layout,
		origin: () => ({ left: 0, top: 0 }),
		selectedRow: () => null,
		handles: () => null,
		ctx: () => null,
		wt: () => null,
		visible: () => ({ left: 0, top: 0, right: 300, bottom: 400 }),
		scroller: () => scroller,
		select: vi.fn(),
		selectLink: vi.fn(),
		showSource: vi.fn(),
		announce: vi.fn(),
		zoom: () => 1,
		zoomTo: vi.fn(),
		hover: vi.fn(),
	} as unknown as GestureHost;
	const gestures = new GanttGestures(host);
	const stop = gestures.attach(overlay);
	const as = (name: string, x: number, init: Omit<PointerInit, 'x' | 'y'>): void =>
		void overlay.dispatchEvent(pointerEvent(name, { x, y: 200, ...init }));
	/** Touch `id` waits out the long-press, then moves from the right band (x 288) away to x 220. */
	const longPressAndAway = (id: number): void => {
		vi.advanceTimersByTime(400);
		for (let x = 288; x >= 220; x -= 2) {
			as('pointermove', x, { id, type: 'touch', primary: id === 1 });
			vi.advanceTimersByTime(16);
		}
		vi.advanceTimersByTime(16 * 10);
	};
	return { scroller, as, longPressAndAway, stop };
}

describe('the Gantt auto-scroll during a bar drag', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('scrolls when a touch drag goes into the right band from the middle (the rig drags)', () => {
		const { scroller, as, stop } = rig();
		as('pointerdown', 150, { id: 1, type: 'touch' });
		vi.advanceTimersByTime(400);
		for (let x = 152; x <= 290; x += 2) {
			as('pointermove', x, { id: 1, type: 'touch' });
			vi.advanceTimersByTime(16);
		}
		vi.advanceTimersByTime(16 * 10);
		expect(scroller.scrollLeft).toBeGreaterThan(0);
		stop();
	});

	it("holds by the dragging finger's press after a cancelled touch with another finger down", () => {
		const { scroller, as, longPressAndAway, stop } = rig();
		// Finger 1 (the DOM's primary) presses mid-chart, finger 2 joins and finger 1 is cancelled:
		// the controller forgets both. Finger 3 then presses in the right band and is not DOM-primary.
		as('pointerdown', 150, { id: 1, type: 'touch' });
		as('pointerdown', 100, { id: 2, type: 'touch', primary: false });
		as('pointercancel', 150, { id: 1, type: 'touch', buttons: 0 });
		as('pointerdown', 290, { id: 3, type: 'touch', primary: false });
		longPressAndAway(3);
		expect(scroller.scrollLeft).toBe(0);
		stop();
	});

	it("holds by the touch's press when a mouse presses between the touch press and its long-press", () => {
		const { scroller, as, longPressAndAway, stop } = rig();
		as('pointerdown', 290, { id: 1, type: 'touch' });
		vi.advanceTimersByTime(100);
		as('pointerdown', 150, { id: 2, type: 'mouse' });
		as('pointerup', 150, { id: 2, type: 'mouse' });
		longPressAndAway(1);
		expect(scroller.scrollLeft).toBe(0);
		stop();
	});

	it("does not scroll toward another pointer's moves during a touch drag (review)", () => {
		const { scroller, as, stop } = rig();
		// Finger 1 drags in the middle of the chart; a mouse moves in the right band meanwhile.
		as('pointerdown', 150, { id: 1, type: 'touch' });
		vi.advanceTimersByTime(400);
		as('pointermove', 152, { id: 1, type: 'touch' });
		for (let i = 0; i < 20; i++) {
			as('pointermove', 295, { id: 2, type: 'mouse', primary: false });
			vi.advanceTimersByTime(16);
		}
		expect(scroller.scrollLeft).toBe(0);
		stop();
	});
});
