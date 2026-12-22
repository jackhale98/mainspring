// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The keys and the focus of a list or board of cards (phase-5.md section 6), for the plan's tasks and for
 * issues.
 *
 * Keys on a row: arrow up and down to the next row, Enter or Space opens it; on a board arrow left and
 * right go to the next column, and with Shift they move the card. A moved row keeps its place under the
 * finger as far as the list can scroll, and the focus goes with it: to the same part of the stepper,
 * else to the row, or to the heading of the shut group it went into. On a swiped board only a card that
 * is started takes the view along to its column, opened: after Done or Not started the column
 * stays, the focus goes to the card that took its place, and the next one is under the finger.
 */
import { tick } from 'svelte';
import { COLUMNS, type BoardColumn } from '../../lib/work/types';

export interface CardListHost {
	root(): HTMLElement | undefined;
	columns(): boolean;
	swipe(): boolean;
	/** The opened row. */
	readonly open: string | null;
	/** The card a press just sent to Done or Not started. */
	readonly leaving: string | null;
	left(): void;
	shut(): void;
	/** Where the card stands now, though its group may be shut. */
	columnOf(id: string): string | undefined;
	press(id: string): void;
	/** Whether the column takes the card. */
	takes(id: string, to: BoardColumn): boolean;
	move(id: string, to: BoardColumn): void;
}

const headOf = (row: Element | null | undefined): HTMLElement | null =>
	row?.querySelector<HTMLElement>('.head') ?? null;

export class CardList {
	readonly #h: CardListHost;
	constructor(host: CardListHost) {
		this.#h = host;
	}

	#row(id: string | null): HTMLElement | null {
		return id === null
			? null
			: (this.#h.root()?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`) ?? null);
	}

	/** Before the rows are drawn again (`$effect.pre`): holds the row a person is on. */
	follow(): void {
		const h = this.#h;
		const root = h.root();
		const active = document.activeElement;
		const row = root?.contains(active) ? active?.closest<HTMLElement>('[data-card]') : null;
		const held = row ?? this.#row(h.open);
		const id = held?.dataset['card'];
		if (!held || !id) return;
		const top = held.getBoundingClientRect().top;
		const column = held.dataset['column'];
		const part = active?.closest('.stepper') ? active.getAttribute('aria-label') : null;
		const from = held.closest('section');
		const at = [...(from?.querySelectorAll('[data-card]') ?? [])].indexOf(held);
		void tick().then(() => {
			const now = this.#row(id);
			if (now?.dataset['column'] === column) return;
			const left = h.leaving === id;
			h.left();
			const swipe = h.swipe();
			const lost = row !== null && !h.root()?.contains(document.activeElement);
			if (now && swipe && left && part === null) {
				if (h.open === id) h.shut();
				const next = from?.querySelectorAll('[data-card]');
				const to = headOf(next?.[Math.min(at, next.length - 1)]) ?? from?.querySelector('h2');
				if (lost) to?.focus({ preventScroll: true });
			} else if (now) {
				const scroller = now.closest<HTMLElement>('[data-scroller]');
				if (h.columns()) {
					const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
					const behavior = swipe && !still ? 'smooth' : 'auto';
					now.scrollIntoView({ block: 'nearest', inline: 'center', behavior });
				} else if (scroller) scroller.scrollTop += now.getBoundingClientRect().top - top;
				const same = [...now.querySelectorAll<HTMLElement>('.stepper [aria-label]:enabled')].find(
					(e) => part !== null && e.getAttribute('aria-label') === part,
				);
				if (lost) (same ?? headOf(now))?.focus({ preventScroll: true });
			} else if (lost) {
				h.root()
					?.querySelector<HTMLElement>(`[data-toggle="${h.columnOf(id)}"]`)
					?.focus({ preventScroll: true });
			}
		});
	}

	keydown(e: KeyboardEvent): void {
		const h = this.#h;
		const head = e.target as HTMLElement;
		if (!head.classList.contains('head') || e.altKey || e.ctrlKey || e.metaKey) return;
		const row = head.closest<HTMLElement>('[data-card]');
		const id = row?.dataset['card'];
		if (!row || !id) return;
		const root = h.root();
		const side = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		if (e.key === 'Enter' || e.key === ' ') h.press(id);
		else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			const rows = [
				...((h.columns() ? row.parentElement : root)?.querySelectorAll('[data-card]') ?? []),
			];
			headOf(rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)])?.focus();
		} else if (h.columns() && side !== 0) {
			const at = COLUMNS.findIndex((c) => c === row.dataset['column']);
			if (e.shiftKey) {
				let to = COLUMNS[at + side];
				// A milestone has no In progress: it goes over it.
				if (to && !h.takes(id, to)) to = COLUMNS[at + 2 * side];
				if (to) h.move(id, to);
			} else {
				for (let c = at + side; COLUMNS[c]; c += side) {
					const next = root?.querySelector<HTMLElement>(
						`[data-group="${COLUMNS[c]}"] .head[tabindex="0"]`,
					);
					if (next) {
						next.focus();
						break;
					}
				}
			}
		} else return;
		e.preventDefault();
	}
}
