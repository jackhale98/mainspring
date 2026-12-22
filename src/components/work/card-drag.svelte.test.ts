// SPDX-License-Identifier: GPL-2.0-or-later
// @vitest-environment jsdom
// Dragging a card (card-drag.svelte.ts): the drop goes to the column under the pointer when it takes the
// card, a finger picks it up only after a hold, and the release leaves no click on the card.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pointerEvent } from '../../lib/gesture/dom-testing';
import { CardDrag } from './card-drag.svelte';

const COLUMNS = ['todo', 'doing', 'done'];

/** Three columns of 100 px side by side; the card stands in the first. */
function rig() {
	document.body.innerHTML = `<div id="b">${COLUMNS.map((c) => `<section data-group="${c}"></section>`).join('')}</div>`;
	const board = document.querySelector<HTMLElement>('#b')!;
	const box = (el: HTMLElement, left: number, width: number): void => {
		el.getBoundingClientRect = () => new DOMRect(left, 0, width, 400);
	};
	box(board, 0, 300);
	board.querySelectorAll<HTMLElement>('section').forEach((s, i) => box(s, i * 100, 100));
	const card = document.createElement('div');
	box(card, 10, 80);
	board.firstElementChild!.append(card);
	const drop = vi.fn();
	const click = vi.fn();
	const drag = new CardDrag<string>({
		scroller: () => board,
		// A milestone: it goes over In progress.
		takes: (_, column) => column === 'done',
		drop,
	});
	card.addEventListener('pointerdown', (e) => drag.down(e as PointerEvent, 'gate', card));
	card.addEventListener('click', click);
	const send = (name: string, x: number, type: 'mouse' | 'touch' = 'mouse'): void => {
		const target: EventTarget = name === 'pointerdown' ? card : window;
		const e = pointerEvent(name, { x, y: 50, type });
		// The same clock as the timers.
		Object.defineProperty(e, 'timeStamp', { value: performance.now() });
		target.dispatchEvent(e);
	};
	return { drag, drop, click, card, send };
}

describe('dragging a card', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => {
		vi.runOnlyPendingTimers();
		vi.useRealTimers();
	});

	it('drops on a column that takes it, and leaves no click', () => {
		const { drag, drop, click, card, send } = rig();
		send('pointerdown', 50);
		send('pointermove', 150);
		expect(drag.view).toMatchObject({ item: 'gate', over: null, x: 110, width: 80 });
		send('pointermove', 240);
		expect(drag.view?.over).toBe('done');
		send('pointerup', 240);
		expect(drop).toHaveBeenCalledExactlyOnceWith('gate', 'done');
		expect(drag.view).toBeNull();
		card.click();
		expect(click).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		card.click();
		expect(click).toHaveBeenCalledOnce();
	});

	it('drops on the last column from the gap beside it, and nowhere far outside', () => {
		const { drag, drop, send } = rig();
		send('pointerdown', 50);
		send('pointermove', 312);
		expect(drag.view?.over).toBe('done');
		send('pointermove', 400);
		expect(drag.view?.over).toBeNull();
		send('pointerup', 400);
		expect(drop).not.toHaveBeenCalled();
	});

	it('does nothing on a column that does not take it, or after Escape', () => {
		const { drag, drop, send } = rig();
		send('pointerdown', 50);
		send('pointermove', 150);
		send('pointerup', 150);
		send('pointerdown', 50);
		send('pointermove', 240);
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		expect(drag.view).toBeNull();
		send('pointerup', 240);
		expect(drop).not.toHaveBeenCalled();
	});

	it('a finger picks it up after a hold; a tap and a swipe do not', () => {
		const { drag, drop, click, card, send } = rig();
		send('pointerdown', 50, 'touch');
		send('pointermove', 90, 'touch');
		expect(drag.view).toBeNull();
		send('pointercancel', 90, 'touch');
		send('pointerdown', 50, 'touch');
		send('pointerup', 50, 'touch');
		card.click();
		expect(click).toHaveBeenCalledOnce();
		send('pointerdown', 50, 'touch');
		vi.advanceTimersByTime(400);
		expect(drag.view?.item).toBe('gate');
		send('pointermove', 240, 'touch');
		send('pointerup', 240, 'touch');
		expect(drop).toHaveBeenCalledOnce();
	});
});
