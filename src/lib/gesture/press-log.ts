// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Where each pointer pressed, by `pointerId`. A drag's edge auto-scroll holds the band the drag
 * began in (`AxisScroll.begin`), so it needs the press of the pointer that is dragging, which is
 * not always the DOM's primary pointer: after a cancelled touch drag with a finger still down the
 * next finger is not primary, and a mouse press between a touch press and its long-press is.
 * Every pointer's press is recorded and the dragging pointer's is looked up by its id.
 */

export interface Press {
	readonly x: number;
	readonly y: number;
}

export class PressLog {
	readonly #by = new Map<number, Press>();

	/** A pointer pressed at a client point (of any kind, primary or not). */
	down(id: number, x: number, y: number): void {
		this.#by.set(id, { x, y });
	}

	/** The pointer was released or cancelled. */
	up(id: number): void {
		this.#by.delete(id);
	}

	/** Where the pointer pressed, or null when it is not down. */
	at(id: number): Press | null {
		return this.#by.get(id) ?? null;
	}

	clear(): void {
		this.#by.clear();
	}
}
