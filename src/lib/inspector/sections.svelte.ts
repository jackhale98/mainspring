// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Which named sections of the side panel's details are open (ADR-0025 #4). One choice for every task
 * and person, kept in this browser: someone who works with priorities opens that section once, and it
 * is open at the next task too. Nothing of the plan is stored.
 */
import { SvelteSet } from 'svelte/reactivity';
import { browserStorage } from '../resources/prefs';
import { isSection, readSections, SECTIONS_KEY, type Section } from './sections';

class DetailSections {
	readonly #open = new SvelteSet<Section>(readSections(browserStorage()));

	isOpen(name: Section): boolean {
		return this.#open.has(name);
	}
	set(name: string, on: boolean): void {
		if (!isSection(name) || this.#open.has(name) === on) return;
		if (on) this.#open.add(name);
		else this.#open.delete(name);
		try {
			browserStorage()?.setItem(SECTIONS_KEY, JSON.stringify([...this.#open]));
		} catch {
			// Storage full or blocked: the choice lasts until the page closes.
		}
	}
}

export const detailSections = new DetailSections();
