// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Dragging a card of the board to another column (phase-5.md section 6; user, 2026-12-22). The shared
 * gesture controller decides when a press is a drag, as for a row of the task list (row-drag.svelte.ts):
 * a mouse after 3 px, a finger after the 350 ms long-press, so that a swipe still scrolls the column and goes
 * to the next one. Near the left or right edge the board scrolls toward the column that is out of
 * sight. Escape or a lost pointer cancels; nothing changes before the drop, and the drop is the
 * same move as the card's buttons make.
 */
import {
	AxisScroll,
	calendarDragSnapper,
	createGestureController,
	type GestureController,
	type GestureInput,
	type GestureIntent,
	type PointerKind,
} from '../../lib/gesture';

export interface CardDragHost<T> {
	/** The box the columns scroll in, sideways. */
	scroller(): HTMLElement | undefined;
	/** Whether the column (its `data-group`) takes the item. */
	takes(item: T, column: string): boolean;
	drop(item: T, column: string): void;
}

export interface CardDragView<T> {
	readonly item: T;
	/** The column under the pointer that takes the card, or null. */
	readonly over: string | null;
	/** The top left corner and the width of the card under the pointer, in viewport px. */
	readonly x: number;
	readonly y: number;
	readonly width: number;
}

/** How far beside the board a pointer still means its last column. */
const EDGE_PX = 24;

export class CardDrag<T> {
	/** The card in hand: from the long-press, or the first px of a mouse. */
	view = $state.raw<CardDragView<T> | null>(null);
	readonly #h: CardDragHost<T>;
	readonly #ctl: GestureController;
	readonly #edge = new AxisScroll();
	#item: T | null = null;
	#el: HTMLElement | null = null;
	/** Where in the card it was pressed. */
	#grab = { x: 0, y: 0, width: 0 };
	#at = { x: 0, y: 0 };
	#timer: ReturnType<typeof setTimeout> | null = null;
	#raf = 0;
	#off: (() => void) | null = null;

	constructor(host: CardDragHost<T>) {
		this.#h = host;
		this.#ctl = createGestureController(
			{ minutesAt: (x) => x, snap: calendarDragSnapper() },
			{},
			{ canDrag: () => true, isSelected: () => false },
		);
	}

	/** On the board: a finger that holds a card does not scroll, and brings up no menu. */
	attach(el: HTMLElement): () => void {
		const touch = (e: TouchEvent): void => {
			if (this.#ctl.claimsTouch && e.cancelable) e.preventDefault();
		};
		const menu = (e: Event): void => {
			if (this.view) e.preventDefault();
		};
		el.addEventListener('touchmove', touch, { passive: false });
		el.addEventListener('contextmenu', menu);
		return () => {
			el.removeEventListener('touchmove', touch);
			el.removeEventListener('contextmenu', menu);
			this.dispose();
		};
	}

	/** A press on a card's header; `card` is the whole card. */
	down(e: PointerEvent, item: T, card: HTMLElement): void {
		if (this.#ctl.state !== 'idle' || (e.pointerType === 'mouse' && e.button !== 0)) return;
		const box = card.getBoundingClientRect();
		this.#item = item;
		this.#el = e.currentTarget as HTMLElement;
		this.#grab = { x: e.clientX - box.left, y: e.clientY - box.top, width: box.width };
		const on = (type: 'move' | 'up' | 'cancel') => (ev: PointerEvent) => this.#event(type, ev);
		const events = {
			pointermove: on('move'),
			pointerup: on('up'),
			pointercancel: on('cancel'),
		};
		const escape = (ev: KeyboardEvent): void => {
			if (ev.key === 'Escape') this.#feed({ type: 'escape' });
		};
		const reset = (): void => this.#feed({ type: 'reset' });
		for (const [type, fn] of Object.entries(events))
			window.addEventListener(type, fn as EventListener);
		window.addEventListener('keydown', escape, true);
		window.addEventListener('blur', reset);
		this.#off = () => {
			for (const [type, fn] of Object.entries(events))
				window.removeEventListener(type, fn as EventListener);
			window.removeEventListener('keydown', escape, true);
			window.removeEventListener('blur', reset);
		};
		this.#event('down', e);
		const s = this.#h.scroller()?.getBoundingClientRect();
		if (s) this.#edge.begin(e.clientX, s.left, s.right);
	}

	#event(type: 'down' | 'move' | 'up' | 'cancel', e: PointerEvent): void {
		this.#at = { x: e.clientX, y: e.clientY };
		const kind: PointerKind =
			e.pointerType === 'touch' || e.pointerType === 'pen' ? e.pointerType : 'mouse';
		this.#feed({
			type,
			id: e.pointerId,
			kind,
			x: e.clientX,
			y: e.clientY,
			clientX: e.clientX,
			clientY: e.clientY,
			t: e.timeStamp,
			target: { kind: 'row-handle', row: 0 },
			buttons: e.buttons,
			modifiers: { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey },
		});
	}

	#feed(input: GestureInput): void {
		for (const i of this.#ctl.send(input)) this.#act(i);
		if (this.#timer !== null) clearTimeout(this.#timer);
		this.#timer = null;
		const at = this.#ctl.timerAt;
		if (at !== null) {
			this.#timer = setTimeout(
				() => this.#feed({ type: 'timer', t: performance.now() }),
				Math.max(0, at - performance.now()),
			);
		}
		if (this.#ctl.state === 'idle' && this.#item !== null) this.#finish();
	}

	#act(i: GestureIntent): void {
		switch (i.type) {
			case 'capture':
				try {
					this.#el?.setPointerCapture(i.id);
				} catch {
					// The pointer is gone.
				}
				return;
			case 'long-press':
				globalThis.navigator?.vibrate?.(10);
				return this.#show();
			case 'drag-start':
				this.#show();
				return this.#pump();
			case 'drag-move':
				return this.#show();
			case 'drag-end': {
				const v = this.view;
				if (v && v.over !== null) this.#h.drop(v.item, v.over);
				return;
			}
			default:
				return;
		}
	}

	#show(): void {
		if (this.#item === null) return;
		const { x, y } = this.#at;
		this.view = {
			item: this.#item,
			over: this.#columnAt(x, y),
			x: x - this.#grab.x,
			y: y - this.#grab.y,
			width: this.#grab.width,
		};
	}

	/** The column nearest the pointer, which may be in the gap beside one; none outside the board. */
	#columnAt(x: number, y: number): string | null {
		const board = this.#h.scroller();
		const box = board?.getBoundingClientRect();
		if (!board || !box || y < box.top || y > box.bottom) return null;
		if (x < box.left - EDGE_PX || x > box.right + EDGE_PX) return null;
		let best: { readonly id: string; readonly off: number } | null = null;
		for (const el of board.querySelectorAll<HTMLElement>('[data-group]')) {
			const b = el.getBoundingClientRect();
			const off = Math.max(b.left - x, x - b.right, 0);
			const id = el.dataset['group'];
			if (id !== undefined && (best === null || off < best.off)) best = { id, off };
		}
		return best && this.#item !== null && this.#h.takes(this.#item, best.id) ? best.id : null;
	}

	/** Each frame of a drag: the board scrolls toward an edge the pointer is near. */
	#pump(): void {
		if (this.#raf !== 0) return;
		let last = performance.now();
		const frame = (now: number): void => {
			this.#raf = 0;
			const el = this.#h.scroller();
			if (this.#ctl.state !== 'dragging' || !el) return;
			const box = el.getBoundingClientRect();
			const v = this.#edge.velocity(this.#at.x, box.left, box.right);
			const before = el.scrollLeft;
			if (v !== 0) el.scrollLeft += (v * Math.min(64, now - last)) / 1000;
			if (el.scrollLeft !== before) this.#show();
			last = now;
			this.#raf = requestAnimationFrame(frame);
		};
		this.#raf = requestAnimationFrame(frame);
	}

	#finish(): void {
		if (this.view) {
			// The click a release leaves behind would open or shut the card.
			const stop = (e: Event): void => {
				e.stopPropagation();
				e.preventDefault();
			};
			window.addEventListener('click', stop, { capture: true, once: true });
			setTimeout(() => window.removeEventListener('click', stop, true), 0);
		}
		this.view = null;
		this.#off?.();
		this.#off = null;
		this.#item = null;
		this.#el = null;
	}

	dispose(): void {
		if (this.#timer !== null) clearTimeout(this.#timer);
		if (this.#raf !== 0) cancelAnimationFrame(this.#raf);
		this.#timer = null;
		this.#raf = 0;
		this.#finish();
	}
}
