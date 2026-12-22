// SPDX-License-Identifier: GPL-2.0-or-later
/** What the lists and boards of the Work view hand to their rows (WorkGroups, WorkCard). */

import type { Snippet } from 'svelte';

/** What a part of the Work view puts in the view's bar (on a phone, in its two lines). */
export interface PartBar {
	readonly choice: Snippet;
	readonly status: Snippet;
}

/** A heading and its rows: a column of a board, or a group of a list. */
export interface CardGroup<T> {
	readonly id: string;
	readonly label: string;
	readonly hint?: string;
	readonly late?: boolean;
	readonly items: readonly T[];
}

export interface CardHandle {
	/** A card of a board: its group and its people show. */
	readonly card: boolean;
	/** The card is in hand: its place stays, faint. */
	readonly held: boolean;
	/** A press on the header that may become a drag; undefined where cards do not move. */
	readonly onpick: ((e: PointerEvent, card: HTMLElement) => void) | undefined;
	/** This row is its list's tab stop. */
	readonly stop: boolean;
	readonly onfocus: () => void;
}

/** What Issues shows in place of the list (IssuesMessage). */
export type Instead = 'off' | 'permission' | 'problem' | 'offline' | 'loading';
