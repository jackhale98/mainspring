// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Dragging a task on the phone's Plan tab (phase-4.md 42): the Gantt's own row drag (gantt/row-drag.svelte.ts)
 * over the outline tree's rows. The grip is on the selected row; a long-press lifts it, the line
 * shows where it would go, and the drop is the same `reorder` action, one text patch and one undo step.
 * The tree gives its geometry (`TreeGeometry`); this gives it the plan. A lazy chunk with the Plan tab.
 */
import { rootsOf } from '../lib/gantt/reorder';
import type { AppState } from '../lib/state/app.svelte';
import type { OutlineRow } from '../lib/state/outline';
import { GanttActor } from './gantt/actor.svelte';
import { RowDrag } from './gantt/row-drag.svelte';

export interface TreeGeometry {
	rows(): readonly OutlineRow[];
	/** Every row's height, without the open row's actions. */
	rowHeight(): number;
	/** The open row's actions: under which row, and how high. */
	gap(): { readonly after: number; readonly px: number } | null;
	/** The client y of the first row's top. */
	top(): number;
	scroller(): HTMLElement | undefined;
	/** A drop was made: the row goes where the finger left it. */
	dropped(): void;
}

export function planDrag(app: AppState, g: TreeGeometry): RowDrag {
	const actor = new GanttActor({
		get app() {
			return app;
		},
		shown: () =>
			app.inspector.view ?? { result: app.run?.lastGood?.result ?? null, analysis: null },
	});
	return new RowDrag({
		rows: () =>
			g.rows().map((r) => ({
				key: r.node.key,
				depth: r.node.level - 1,
				kind: r.expandable ? 'container' : 'task',
				expanded: r.expandable ? r.expanded : null,
			})),
		tree: () => app.outline.byKey,
		roots: () =>
			rootsOf(
				app.outline.byKey,
				app.outline.tasks.map((n) => n.key),
			),
		rowHeight: () => g.rowHeight(),
		gap: () => g.gap(),
		bodyTop: () => g.top(),
		visible: () => {
			const r = g.scroller()?.getBoundingClientRect();
			return { left: r?.left ?? 0, top: r?.top ?? 0, right: r?.right ?? 0, bottom: r?.bottom ?? 0 };
		},
		scroller: () => g.scroller(),
		nameOf: (k) => app.outline.byKey.get(k)?.name ?? app.outline.byKey.get(k)?.localId ?? k,
		open: (k) => {
			if (app.collapsed.has(k)) app.toggleNode(k);
		},
		move: (k, parent, index, basedOn) => {
			const task = app.outline.byKey.get(k)?.id;
			if (!task) return;
			g.dropped();
			void actor.run(
				{ type: 'reorder', task, parent, index },
				{ defer: true, ...(basedOn === undefined ? {} : { basedOn }) },
			);
		},
		version: () => app.outline.version,
		// The grip is for a pointer only (aria-hidden); the buttons beside it do the same, and the
		// move's own toast says what was done.
		announce: () => undefined,
	});
}
