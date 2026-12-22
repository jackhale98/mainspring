// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Focus and scroll helpers between the inspector and the list its task was chosen in: the Gantt's
 * task list (phase-2.md 10.2, 10.3), the Plan tab's tree on a phone (phase-4.md section 37), or the rows
 * of the Work view (phase-5.md section 6).
 * The treegrid mounts only the rows near the viewport, so a row that is not mounted is not found,
 * and the helpers then do nothing.
 */

const rowOf = (root: ParentNode, key: string): HTMLElement | null =>
	// The Gantt stays in the page, hidden, behind the Plan tab: only a list that shows counts.
	[
		...root.querySelectorAll<HTMLElement>(
			`:is([role="treegrid"] [role="row"], [role="tree"] [role="treeitem"], [data-work-list] .head)[data-key="${CSS.escape(key)}"]`,
		),
	].find((el) => el.closest('[hidden]') === null) ?? null;

/** Puts the keyboard focus back on a task's row in the list; false when it is not mounted. */
export function focusRow(key: string | null, root: ParentNode = document): boolean {
	const row = key === null ? null : rowOf(root, key);
	if (!row) return false;
	row.focus({ preventScroll: true });
	return true;
}

/**
 * Scrolls the chart so that a task's row ends above a sheet `height` px high at the bottom of the
 * viewport (WCAG 2.4.11: a sheet never covers the focused row). The chart needs room to scroll
 * that far: Gantt.svelte adds the sheet's height below its rows (`--gantt-inset`).
 */
export function keepRowClear(
	key: string | null,
	height: number,
	root: ParentNode = document,
	viewport: number = window.innerHeight,
): void {
	const row = key === null || height <= 0 ? null : rowOf(root, key);
	const scroller = row?.closest<HTMLElement>('.scroller, [data-scroller]');
	if (!row || !scroller) return;
	const limit = viewport - height - 8;
	const over = row.getBoundingClientRect().bottom - limit;
	if (over > 0) scroller.scrollTop += over;
}
