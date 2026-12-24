// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * When a cloud plan looks for other people's changes and when it saves itself (traits.ts, whose
 * numbers these are; ADR-0028 #5, #6). The controller (controller.svelte.ts) owns one per plan.
 *
 * - **Looks**: every `checkEveryMs` while the page is in use, every `IDLE_CHECK_MS` after
 *   `IDLE_AFTER_MS` without input, each a tenth earlier or later at random so that devices do not move
 *   in step; never while the page is hidden, and always while it is shown, whatever runs. Input after a
 *   rest looks at once when a look is due by the shorter time. On return to the page and when online
 *   again it looks and sends (`sync`). The looks are the retry of what waits (cloud-flow.ts).
 * - **Saves**: `SAVE_AFTER_MS` after the last change, but at most `SAVE_AT_LEAST_MS` after the first
 *   one that is not saved, and at once when the page is hidden.
 */
import { onReturn } from '../storage/folder-changes';
import type { CloudFlow } from './cloud-flow';
import type { Page } from './controller.svelte';
import {
	IDLE_AFTER_MS,
	IDLE_CHECK_MS,
	SAVE_AFTER_MS,
	SAVE_AT_LEAST_MS,
	type PlaceTraits,
} from './traits';

export interface TimerOptions {
	readonly flow: CloudFlow;
	readonly page: Page | null;
	readonly traits: PlaceTraits;
	/** Whether the plan saves itself now (the switch). */
	readonly savesItself: () => boolean;
	/** Whether something is not at the service yet. */
	readonly unsent: () => boolean;
	readonly random?: () => number;
}

const INPUT = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
type Timer = ReturnType<typeof setTimeout> | undefined;

export class CloudTimers {
	readonly #o: TimerOptions;
	readonly #offs: Array<() => void> = [];
	#save: Timer;
	/** The first change that no save has taken yet. */
	#since: number | null = null;
	#look: Timer;
	#input = Date.now();
	#looked = Date.now();
	#off = false;

	constructor(o: TimerOptions) {
		this.#o = o;
		const { page } = o;
		if (!page) return;
		const on = (t: EventTarget, type: string, f: () => void) => {
			t.addEventListener(type, f, { passive: true, capture: true });
			this.#offs.push(() => t.removeEventListener(type, f, { capture: true }));
		};
		for (const type of INPUT) on(page.win, type, () => this.#used());
		on(page.win, 'online', () => void this.#sync());
		on(page.win, 'pagehide', () => this.#now());
		on(page.doc, 'visibilitychange', () => {
			// `onReturn` leaves out a return while the sync of the last one runs: the looks go on.
			this.#arm();
			if (page.doc.visibilityState === 'hidden') this.#now();
		});
		this.#offs.push(onReturn(() => this.#sync(), page));
		this.#arm();
	}

	/** The text changed, or something is left to save. */
	soon(): void {
		if (this.#off || !this.#o.savesItself()) return;
		const now = Date.now();
		this.#since ??= now;
		clearTimeout(this.#save);
		const ms = Math.min(SAVE_AFTER_MS, this.#since + SAVE_AT_LEAST_MS - now);
		this.#save = setTimeout(() => this.#now(), Math.max(ms, 0));
	}

	/** The switch was turned off. */
	hold(): void {
		clearTimeout(this.#save);
		this.#since = null;
	}

	dispose(): void {
		this.#off = true;
		this.hold();
		clearTimeout(this.#look);
		for (const off of this.#offs.splice(0)) off();
	}

	/** Saves what waits for its moment. */
	#now(): void {
		if (this.#since === null) return;
		this.hold();
		void this.#o.flow.saveItself();
	}

	/** The person comes back, or the network does. */
	#sync(): Promise<unknown> {
		this.#input = this.#looked = Date.now();
		this.#arm();
		return this.#o.flow.sync();
	}

	#used(): void {
		const now = Date.now();
		const rested = now - this.#input >= IDLE_AFTER_MS;
		this.#input = now;
		if (rested) this.#arm();
	}

	#arm(): void {
		clearTimeout(this.#look);
		const { page, traits, random = Math.random } = this.#o;
		const every = traits.checkEveryMs;
		if (this.#off || !page || every === null || page.doc.visibilityState === 'hidden') return;
		const now = Date.now();
		const ms = now - this.#input >= IDLE_AFTER_MS ? Math.max(IDLE_CHECK_MS, every) : every;
		const at = this.#looked + ms * (0.9 + 0.2 * random());
		this.#look = setTimeout(() => void this.#check(), Math.max(at - now, 0));
	}

	async #check(): Promise<void> {
		this.#looked = Date.now();
		try {
			const o = await this.#o.flow.check();
			// What a merge left to send has its moment too.
			if (o.kind === 'synced' && o.pulled && this.#o.unsent()) this.soon();
		} finally {
			this.#arm();
		}
	}
}
