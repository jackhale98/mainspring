// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The status marks of the Gantt's names (ADR-0029). The Gantt is in the first load, which has no room
 * for them, so the marks are not part of its rows: this code, fetched when a result has notes, puts one
 * into the name cell of each task above the lowest level and follows the rows as they come and go. It
 * only adds its own element, and makes it the row's description, which someone who moves by row hears
 * after the row's name; the cell stays the Gantt's.
 */
import { mount, unmount } from 'svelte';
import type { JournalResult } from '../../engine/protocol';
import type { AppState } from '../../lib/state/app.svelte';
import StatusMark from './StatusMark.svelte';

let ids = 0;
const NAME_CELLS = '[data-key^="task:"] > [data-col="name"]';

/** Puts the marks of one journal into the cells and keeps them there; returns how to take them off. */
export function marksOf(journal: JournalResult, root: HTMLElement): () => void {
	const marks = new Map<Element, object>();
	const paint = (): void => {
		for (const [cell, mark] of marks)
			if (!cell.isConnected) {
				void unmount(mark);
				marks.delete(cell);
			}
		for (const cell of root.querySelectorAll(NAME_CELLS)) {
			const row = cell.parentElement;
			const task = row?.getAttribute('data-key')?.slice('task:'.length);
			if (marks.has(cell) || !task || !Object.hasOwn(journal.alerts, task)) continue;
			const grip = cell.querySelector(':scope > .grip');
			const at = grip ? { anchor: grip } : {};
			const id = `status-mark-${ids++}`;
			marks.set(cell, mount(StatusMark, { target: cell, ...at, props: { journal, task, id } }));
			row?.setAttribute('aria-describedby', id);
		}
	};
	const rows = new MutationObserver(paint);
	rows.observe(root, { childList: true, subtree: true });
	paint();
	return () => {
		rows.disconnect();
		for (const [cell, mark] of marks) {
			cell.parentElement?.removeAttribute('aria-describedby');
			void unmount(mark);
		}
		marks.clear();
	};
}

const painted = new WeakSet<AppState>();

/** Keeps the marks as the newest result of this app says, from the first call on. */
export function paintMarks(app: AppState): void {
	if (painted.has(app)) return;
	painted.add(app);
	$effect.root(() => {
		$effect(() => {
			const journal = app.run?.lastGood?.result.journal;
			return journal && marksOf(journal, document.body);
		});
	});
}
