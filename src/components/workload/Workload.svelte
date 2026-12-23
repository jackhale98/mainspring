<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The workload heatmap (phase-3.md 9.3, 8.1, 10; T14): people (rows) by day, week or month
	(columns), hours or percent per cell, bands from the design tokens, group rows that sum their
	members. One native scroll container holds a grid of four cells, which keeps the header and the
	name column in place with `position: sticky` (as the Gantt does): the time header on top (DOM
	text), the name column on the left (DOM, the visible rows only), the plot in the middle (two
	canvases holding a window of the content, heat-paint.ts) with the ARIA mirror over it.

	The heatmap never changes the schedule or the text. It draws the load model of the newest good
	result (heat-state.svelte.ts builds it in an idle task) and sends intents: a tap or click
	selects a cell and opens its details, and a rebalance drag, the details' menus and the Alt+arrow keys become `RebalanceAction`s for
	the planner through rebalance-adapter.ts. While a newer schedule runs the picture dims, with no
	rebuild (`withDimmed`).

	The details (CellDetails.svelte) are in the desktop's shared side panel; on a tablet with the room, in a
	column beside the plot; else in the grid itself, right under the cell's row, where the layout keeps
	room for them (heat-layout.ts `gap`) and a second tap closes them (phase-5.md, release 5c).

	Zoom is the bucket (Day, Week, Month): the toolbar, Ctrl+wheel and a trackpad pinch over the plot,
	a pinch of two fingers, and + and - in the grid. The cell under the pointer, or the middle of the
	view, stays where it is. Keyboard: the grid pattern (heat-mirror.ts `moveFocus`), Enter or Space
	for the details, Escape to close them.

	Over 400 lines on purpose: this one component owns the scroll container, the zoom and the focus
	and selection, and they only work together (as Gantt.svelte does); the logic is in lib/workload.
-->
<script lang="ts">
	import { showsRing } from '../../lib/ui/input-modality';
	import { flushSync, onMount, tick, untrack, type Snippet } from 'svelte';
	import { GanttEnv } from '../gantt/gantt-env.svelte';
	import { ctrlWheel } from '../gantt/ctrl-wheel';
	import { OVERSCAN_ROWS, OVERSCAN_X, paintWindow, type PaintWindow } from '../../lib/gantt/layout';
	import { todayOf } from '../../lib/gantt/model';
	import { resourceOrder } from '../../lib/gantt/resource-order';
	import { placeholdersOf } from '../../lib/resources/placeholders';
	import type { GanttCalendar } from '../../lib/gantt/ticks';
	import type { MoveKind } from '../../lib/gantt/intents';
	import type { AppState } from '../../lib/state/app.svelte';
	import { originOf } from '../../lib/state/selection.svelte';
	import { workloadStrings as W } from '../../lib/strings-workload';
	import { cellDetails, cellInfo, cellName, type DetailTask } from '../../lib/workload/heat-cell';
	import { axisLabels } from '../../lib/workload/heat-labels';
	import { heatLayout, type Box, type Cell } from '../../lib/workload/heat-layout';
	import { buildMirror, mirrorRange, moveFocus, type Mirror } from '../../lib/workload/heat-mirror';
	import type { HeatLine } from '../../lib/workload/heat-paint';
	import { ZOOMS } from '../../lib/workload/heat-prefs';
	import { FALLBACK_HEAT_THEME, colWidthOf, heatThemeOf } from '../../lib/workload/heat-theme';
	import type { BucketKind } from '../../lib/workload/types';
	import LazyMount from '../app/LazyMount.svelte';
	import Mark from '../app/Mark.svelte';
	import CellDetails from './CellDetails.svelte';
	import HeatGrid from './HeatGrid.svelte';
	import HeatHeader from './HeatHeader.svelte';
	import HeatNames from './HeatNames.svelte';
	import HeatPlot from './HeatPlot.svelte';
	import { HeatGestures } from './heat-gestures.svelte';
	import { HeatState } from './heat-state.svelte';
	import { RebalanceHost } from './rebalance-host.svelte';
	import { followPlan } from '../../lib/state/plan-follow';
	import { installWorkloadHook } from './test-hook';
	import WhichTask from './WhichTask.svelte';
	import WorkloadBar from './WorkloadBar.svelte';

	interface Props {
		app: AppState;
		/** A phone: the toolbar is a row of the view itself; elsewhere it is the People bar's. */
		phone: boolean;
		/** This is the view on screen (it stays mounted while another People view shows). */
		active: boolean;
		/** Puts this view's toolbar in the People bar (a desktop and a tablet). */
		setBar: (bar: Snippet | null) => void;
	}
	let { app, phone, active, setBar }: Props = $props();

	/** The view's width from which a tablet has the details beside the plot. */
	const BESIDE_MIN = 760;
	const loads = new HeatState();
	const env = new GanttEnv();
	let root: HTMLDivElement | undefined = $state();
	let scroller: HTMLDivElement | undefined = $state();
	let plotCell: HTMLDivElement | undefined = $state();
	let scrollLeft = $state(0);
	let scrollTop = $state(0);
	let scrollerW = $state(0);
	let scrollerH = $state(0);
	/** The name column's width (a probe of its token), and the view's. */
	let namesW = $state(0);
	let mainW = $state(0);

	// The plan's preferences; the model from the newest good result, built in an idle task.
	const follow = followPlan(
		(k) => loads.use(k),
		(k) => loads.rekey(k),
	);
	$effect(() => {
		const serial = app.openSerial;
		const key = app.planKey;
		untrack(() => follow(serial, key));
	});
	// A view that is not on screen builds nothing: it takes the newest result when it is shown again.
	$effect(() => {
		const result = app.run?.lastGood?.result ?? null;
		const index = app.index;
		if (active) loads.offer(result, index);
	});
	onMount(() => () => loads.dispose());
	// Back on screen: take up what the lanes wrote to the shared preferences (the open groups).
	$effect(() => {
		if (active) untrack(() => loads.refresh());
	});

	const dimmed = $derived(app.run?.outdated ?? false);
	const model = $derived(loads.shown(dimmed));
	const prefs = $derived(loads.prefs);
	const result = $derived(loads.built?.result ?? null);
	const project = $derived(result?.project ?? null);
	const heat = $derived.by(() => {
		void env.theme;
		return root ? heatThemeOf(root) : FALLBACK_HEAT_THEME;
	});
	const cal = $derived<GanttCalendar | null>(
		project
			? {
					startEpoch: Date.parse(project.start) / 1000,
					env: { zone: project.timezone, zones: loads.zones },
				}
			: null,
	);
	const labels = $derived(model && cal ? axisLabels(cal, model.axis) : null);
	const taskNames = $derived(new Map((result?.tasks ?? []).map((t) => [t.id, t.name])));

	// --- Selection and focus, by person and column; the row follows the model (a collapse moves it).
	let sel = $state.raw<{ id: string; col: number } | null>(null);
	let focusRef = $state.raw<{ id: string; col: number } | null>(null);
	let focusVisible = $state(false);
	let focusNonce = $state(0);
	let detailsOpen = $state(false);
	const rowOf = $derived(new Map((model?.rows ?? []).map((r, i) => [r.id, i])));
	const cellOf = (r: { id: string; col: number } | null): Cell | null => {
		const row = r ? rowOf.get(r.id) : undefined;
		return r && row !== undefined && r.col < (model?.axis.count ?? 0) ? { row, col: r.col } : null;
	};
	const selected = $derived(cellOf(sel));
	const focus = $derived(cellOf(focusRef));
	/** The row whose cell is open. */
	const openRow = $derived(detailsOpen && selected ? selected.row : null);

	// --- Where a cell's details are: the desktop's side panel, a column beside the plot where a tablet has
	// the room, else in the grid, under the cell's row (the rows below move down).
	const place = $derived<'panel' | 'beside' | 'inline'>(
		app.inspector.panel ? 'panel' : mainW >= BESIDE_MIN ? 'beside' : 'inline',
	);
	/** The height of the card in the grid, once it is measured. */
	let cardH = $state(0);

	const layout = $derived(
		heatLayout(model?.rows.length ?? 0, model?.axis.count ?? 0, {
			rowHeight: heat.rowHeight,
			colWidth: colWidthOf(heat, prefs.zoom),
			gap: place === 'inline' && openRow !== null ? { after: openRow, height: cardH } : null,
		}),
	);

	const headerH = $derived(2 * heat.headerRow);
	const viewW = $derived(Math.max(0, scrollerW - namesW));
	const viewH = $derived(Math.max(0, scrollerH - headerH));

	let paintWin = $state.raw<PaintWindow>({ x: 0, y: 0, w: 0, h: 0 });
	$effect(() => {
		const prev = untrack(() => paintWin);
		const rows = env.coarse ? 3 : OVERSCAN_ROWS;
		const next = paintWindow(
			{ x: scrollLeft, y: scrollTop, w: viewW, h: viewH },
			{ w: layout.width, h: layout.height },
			{ overscanX: OVERSCAN_X, overscanY: rows * heat.rowHeight },
			prev,
		);
		if (next !== prev) paintWin = next;
	});
	const near = $derived(layout.range({ x: 0, y: scrollTop, w: 1, h: viewH }, OVERSCAN_ROWS, 0));
	const firstRow = $derived(near.r0);
	const lastRow = $derived(near.r1);
	const order = $derived(resourceOrder(result));

	// Today and the status date, as the Gantt's lines are: today solid, the status date dashed, one
	// solid line when they are within an hour. The clock is not in the model.
	const todayMin = $derived(todayOf(project, env.nowMs));
	const statusMin = $derived(
		project ? Math.round((Date.parse(project.now) - Date.parse(project.start)) / 60_000) : null,
	);
	const marks = $derived.by(() => {
		const out: Array<{ at: number; kind: HeatLine['kind'] }> = [];
		const merged = todayMin !== null && statusMin !== null && Math.abs(todayMin - statusMin) <= 60;
		if (merged) out.push({ at: statusMin as number, kind: 'both' });
		else {
			if (statusMin !== null) out.push({ at: statusMin, kind: 'status' });
			if (todayMin !== null) out.push({ at: todayMin, kind: 'today' });
		}
		return { list: out, merged };
	});
	const lines = $derived.by<HeatLine[]>(() => {
		if (!model) return [];
		const out: HeatLine[] = [];
		for (const m of marks.list) {
			const x = layout.xOfMinute(model.axis, m.at);
			if (x !== null) out.push({ x, kind: m.kind });
		}
		return out;
	});
	const lineState = (at: number | null): 'on' | 'off' | null =>
		at === null || !model ? null : layout.xOfMinute(model.axis, at) === null ? 'off' : 'on';
	const todayCol = $derived(todayMin !== null && model ? model.axis.indexOf(todayMin) : -1);

	const refOf = (c: Cell): { id: string; col: number } => ({
		id: model?.rows[c.row]?.id ?? '',
		col: c.col,
	});

	const lineOf = (c: Cell | null): string =>
		c && model && labels
			? cellName(
					cellInfo(model, labels, c.row, c.col, prefs.thresholds),
					prefs.unit,
					prefs.thresholds,
				)
			: '';
	const selectedLine = $derived(lineOf(selected));

	const details = $derived(
		detailsOpen && selected && model && labels && loads.built
			? cellDetails({
					model,
					labels,
					availability: loads.built.availability,
					thresholds: prefs.thresholds,
					row: selected.row,
					col: selected.col,
					taskName: (id) => taskNames.get(id) ?? id,
				})
			: null,
	);
	const people = $derived(
		(model?.rows ?? []).flatMap((r, row) => (r.group ? [] : [{ row, name: r.name }])),
	);
	const periods = $derived.by(() => {
		if (!labels || !selected) return [];
		const out: Array<{ col: number; text: string }> = [];
		const lo = Math.max(0, selected.col - 26);
		const hi = Math.min(layout.cols, selected.col + 27);
		for (let c = lo; c < hi; c++) out.push({ col: c, text: labels.period[c] ?? '' });
		return out;
	});

	function select(c: Cell): void {
		sel = refOf(c);
		focusRef = sel;
		rebalance.note = '';
		// The shared selection (6.7), so the details of T17 and T18 can follow the cell.
		if (sel.id !== '') app.selection.selectCell(sel.id, c.col, prefs.zoom);
	}

	// --- The ARIA mirror: rebuilt when the model changes and 150 ms after a scroll stops.
	let mirror = $state.raw<Mirror | null>(null);
	let mirrorTimer: ReturnType<typeof setTimeout> | null = null;
	function rebuildMirror(): void {
		if (!model || !labels || viewW <= 0) {
			mirror = null;
			return;
		}
		const visible = layout.range({ x: scrollLeft, y: scrollTop, w: viewW, h: viewH }, 0, 0);
		mirror = buildMirror({
			model,
			labels,
			thresholds: prefs.thresholds,
			unit: prefs.unit,
			range: mirrorRange(visible, focus),
		});
	}
	$effect(() => {
		void [model, labels, prefs.thresholds, prefs.unit, layout, viewW, viewH];
		untrack(rebuildMirror);
	});
	onMount(() => () => mirrorTimer && clearTimeout(mirrorTimer));

	function onscroll(): void {
		if (!scroller) return;
		scrollLeft = scroller.scrollLeft;
		scrollTop = scroller.scrollTop;
		gestures.scrolled();
		if (mirrorTimer) clearTimeout(mirrorTimer);
		mirrorTimer = setTimeout(rebuildMirror, 150);
	}

	/** How much of the plot the side panel lies over, when it is a drawer. */
	function covered(): number {
		const drawer = document.querySelector('[data-testid="inspector"][data-drawer]');
		if (!drawer || !scroller) return 0;
		const over = scroller.getBoundingClientRect().right - drawer.getBoundingClientRect().left;
		return Math.max(0, Math.min(over, viewW - layout.colWidth));
	}

	/** Scrolls a cell into the visible part of the plot, with a little room. */
	function reveal(c: Cell): void {
		if (!scroller) return;
		const b = layout.box(c);
		const pad = 4;
		let left = scroller.scrollLeft;
		let top = scroller.scrollTop;
		const width = viewW - covered();
		if (b.x < left) left = b.x - pad;
		else if (b.x + b.w > left + width) left = b.x + b.w - width + pad;
		if (b.y < top) top = b.y - pad;
		else if (b.y + b.h > top + viewH) top = b.y + b.h - viewH + pad;
		scroller.scrollLeft = Math.max(0, left);
		scroller.scrollTop = Math.max(0, top);
		scrollLeft = scroller.scrollLeft;
		scrollTop = scroller.scrollTop;
	}

	/** Scrolls so that a cell is the plot's top left (the end-to-end gate walks the grid this way). */
	/** Centres a cell in the plot, clear of the drag's edge auto-scroll bands. */
	function scrollToCell(c: Cell): void {
		if (!scroller) return;
		scroller.scrollLeft = Math.max(0, layout.colLeft(c.col) - (viewW - layout.colWidth) / 2);
		scroller.scrollTop = Math.max(0, layout.rowTop(c.row) - (viewH - heat.rowHeight) / 2);
		scrollLeft = scroller.scrollLeft;
		scrollTop = scroller.scrollTop;
	}

	function goToday(): boolean {
		if (!scroller || !model || todayMin === null) return false;
		const x = layout.xOfMinute(model.axis, todayMin);
		if (x === null) return false;
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
		scroller.scrollTo({ left: Math.max(0, x - viewW / 2), behavior: reduce ? 'auto' : 'smooth' });
		return true;
	}

	// --- Zoom: day, week, month. The minute under the anchor stays under it.
	let liveText = $state('');
	let flip = false;
	function announce(text: string): void {
		if (text === '') return;
		flip = !flip;
		liveText = flip ? text : `${text}​`;
	}

	function zoomTo(kind: BucketKind, anchorX = viewW / 2): void {
		if (kind === prefs.zoom || !scroller || !model) return;
		const m = model;
		const hadFocus = !!document.activeElement?.closest('[data-testid="heat-grid"]');
		const anchorMin = layout.minuteAtX(m.axis, scrollLeft + anchorX);
		const selMin = selected ? (m.axis.bounds[selected.col] as number) : null;
		const selId = sel?.id;
		const focusId = focusRef?.id;
		const focusMin = focus ? (m.axis.bounds[focus.col] as number) : null;
		flushSync(() => loads.setZoom(kind));
		const next = loads.built?.model;
		if (!next) return;
		const col = (min: number | null): number => (min === null ? -1 : next.axis.indexOf(min));
		sel = selId !== undefined && col(selMin) >= 0 ? { id: selId, col: col(selMin) } : null;
		focusRef =
			focusId !== undefined && col(focusMin) >= 0 ? { id: focusId, col: col(focusMin) } : null;
		const x = layout.xOfMinute(next.axis, anchorMin);
		scroller.scrollLeft = Math.max(0, (x ?? 0) - anchorX);
		scrollLeft = scroller.scrollLeft;
		announce(`${W.zoom}: ${W.level[kind]}`);
		// The mirror is rebuilt for the new columns: a keyboard user keeps their place.
		if (hadFocus) {
			untrack(rebuildMirror);
			focusNonce++;
		}
	}

	function stepZoom(dir: 1 | -1, clientX: number): void {
		const at = ZOOMS.indexOf(prefs.zoom) - dir;
		const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, at))];
		if (!next || !scroller) return;
		zoomTo(next, Math.max(0, clientX - scroller.getBoundingClientRect().left - namesW));
	}

	let wheelAcc = 0;
	let wheelAt = 0;
	function onZoomWheel(e: WheelEvent): void {
		const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
		if (e.timeStamp - wheelAt > 300) wheelAcc = 0;
		wheelAt = e.timeStamp;
		wheelAcc += e.deltaY * unit;
		if (Math.abs(wheelAcc) < 60) return;
		const dir = wheelAcc < 0 ? 1 : -1;
		wheelAcc = 0;
		stepZoom(dir, e.clientX);
	}

	// --- Details, taps and keys
	function openDetails(c: Cell): void {
		select(c);
		detailsOpen = true;
		app.inspector.cellPressed++;
	}

	// A request to show a person at a time (the health panel's "Open in Workload", a "Why here?"
	// link to a person's cell; AppState.peopleGoto): taken once the heatmap is on screen with a
	// model. The person's group is opened when it is closed, the cell is selected with its details
	// open, and it is scrolled to the middle of the plot.
	$effect(() => {
		const g = app.peopleGoto;
		if (!g || !active || !model || !labels) return;
		untrack(() => {
			const row = rowOf.get(g.resource);
			if (row === undefined) {
				// Hidden in a closed group: open it, and the model's rebuild brings the request back here.
				const byId = new Map((result?.resources ?? []).map((r) => [r.id, r]));
				for (
					let at = byId.get(g.resource)?.parent ?? null;
					at !== null;
					at = byId.get(at)?.parent ?? null
				) {
					if (prefs.collapsed.includes(at)) {
						loads.toggleGroup(at);
						return;
					}
				}
				app.peopleGoto = null;
				return;
			}
			app.peopleGoto = null;
			const col = model.axis.indexOf(g.at);
			if (col < 0) return;
			const c = { row, col };
			openDetails(c);
			void tick().then(() => scrollToCell(c));
		});
	});

	/** Where the pressed row was in the plot: it stays there when a card above it goes. */
	let held: number | null = null;
	/** A press opens the cell's details; in the grid a second one closes them. */
	function tap(c: Cell | null): void {
		if (!c) return;
		if (c.row !== openRow) held = layout.rowTop(c.row) - scrollTop;
		const again = detailsOpen && selected?.row === c.row && selected.col === c.col;
		if (again && place === 'inline') closeDetails();
		else openDetails(c);
	}

	/** The period before or after, of the same person. */
	function step(by: -1 | 1): void {
		if (!selected) return;
		const c = { row: selected.row, col: selected.col + by };
		select(c);
		reveal(c);
	}

	// The card in the grid is brought into view as it opens or grows, with its row above it.
	$effect(() => {
		if (place !== 'inline' || openRow === null || cardH === 0) return;
		const row = layout.rowTop(openRow);
		const foot = row + layout.rowHeight + cardH;
		untrack(() => {
			if (!scroller) return;
			let top = held === null ? scrollTop : row - Math.max(0, held);
			held = null;
			if (foot > top + viewH) top = Math.min(row, foot - viewH);
			if (top === scrollTop) return;
			scroller.scrollTop = top;
			scrollTop = scroller.scrollTop;
		});
	});

	// A desktop: the side panel shows them, while this view is on screen. One pane for as long as they are
	// open: a new schedule draws in it, and does not take the panel from Settings or Health.
	const inPanel = $derived(active && details !== null && place === 'panel');
	$effect(() => {
		if (!inPanel) return;
		const pane = { body: cellDetailsPane, close: closeDetails };
		app.inspector.cell = pane;
		// The panel takes room, or lies over the plot: the cell stays in view.
		void tick().then(() => untrack(() => selected && reveal(selected)));
		return () => {
			if (app.inspector.cell === pane) app.inspector.cell = null;
		};
	});
	// What is selected in a view after the cell (a task or a person in the outline) has the panel instead.
	$effect(() => {
		const s = app.selection.current;
		if (s && s.kind !== 'cell' && s.kind !== 'days' && originOf(s) === 'visual')
			untrack(() => (detailsOpen = false));
	});
	// Its group was closed: the cell does not come back open with it.
	$effect(() => {
		if (sel && model && !rowOf.has(sel.id)) untrack(() => (detailsOpen = false));
	});

	function closeDetails(refocus = false): void {
		const inside = refocus || !!document.activeElement?.closest('[data-testid="cell-details"]');
		detailsOpen = false;
		nudges.end();
		if (inside) focusNonce++;
	}

	function moveTo(next: Cell): void {
		focusRef = refOf(next);
		reveal(next);
		focusNonce++;
		untrack(rebuildMirror);
		if (!detailsOpen) return;
		sel = focusRef;
		rebalance.note = '';
	}

	function onkey(e: KeyboardEvent, c: Cell): void {
		if (!model) return;
		const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
		if (plain && (e.key === '+' || e.key === '=' || e.key === '-')) {
			e.preventDefault();
			stepZoom(
				e.key === '-' ? -1 : 1,
				(scroller?.getBoundingClientRect().left ?? 0) + namesW + viewW / 2,
			);
			return;
		}
		if (plain && (e.key === 'Enter' || e.key === ' ')) {
			e.preventDefault();
			openDetails(c);
			return;
		}
		if (e.key === 'Escape' && detailsOpen) {
			e.stopPropagation();
			closeDetails();
			return;
		}
		const next = moveFocus(
			c,
			{ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, shift: e.shiftKey },
			{
				rows: layout.rows,
				cols: layout.cols,
				page: Math.max(1, Math.floor(viewH / heat.rowHeight) - 1),
				today: todayCol >= 0 ? todayCol : null,
			},
		);
		if (!next) return;
		e.preventDefault();
		moveTo(next);
	}

	// --- Rebalance: drops, the details' menus and the Alt+arrow keys (rebalance-host.svelte.ts)
	const rebalance = new RebalanceHost({
		app,
		loads,
		taskNames: () => taskNames,
		announce: (text) => announce(text),
	});
	const nudges = rebalance.nudges;

	function moveTask(t: DetailTask, to: { row: number } | { col: number }): void {
		if (model) rebalance.moveTask(model, selected, t, to);
	}

	async function nudge(t: DetailTask, axis: 'person' | 'period', step: -1 | 1): Promise<void> {
		if (model) await rebalance.nudge(model, selected, t, axis, step);
	}

	/** Filters the chart to the person of the cell (a group's cell: no person), selects the task, shows the Gantt. */
	function showInGantt(t: DetailTask): void {
		const row = selected && model ? model.rows[selected.row] : null;
		void app.showInGantt(t.task, row && !row.group ? row.id : null);
	}

	function visibleBox(): Box {
		const r = scroller?.getBoundingClientRect();
		if (!r) return { x: 0, y: 0, w: 0, h: 0 };
		return {
			x: r.left + namesW,
			y: r.top + headerH,
			w: Math.max(0, r.width - namesW),
			h: Math.max(0, r.height - headerH),
		};
	}

	// A new model: the gestures forget the targets they looked up.
	$effect(() => {
		void model;
		untrack(() => gestures.reset());
	});

	const gestures = new HeatGestures({
		layout: () => layout,
		model: () => model,
		labels: () => labels,
		origin: () => plotCell?.getBoundingClientRect() ?? { left: 0, top: 0 },
		scroller: () => scroller,
		visible: visibleBox,
		tap,
		open: openDetails,
		check: rebalance.check,
		drop: rebalance.drop,
		zoomStep: stepZoom,
		announce,
	});

	onMount(() => {
		const stop = root ? env.attach(root) : () => undefined;
		const hook = installWorkloadHook(new URLSearchParams(location.search), () => ({
			model,
			layout,
			result,
			origin: plotCell?.getBoundingClientRect() ?? { left: 0, top: 0 },
			scroller,
			zoom: prefs.zoom,
			reveal,
			scrollToCell,
			rebuildMirror,
		}));
		return () => {
			stop();
			hook();
			gestures.dispose();
		};
	});

	// The toolbar is the People bar's on a desktop and a tablet, and a row of this view on a phone.
	$effect(() => {
		if (!active || phone) return;
		setBar(toolbar);
		return () => setBar(null);
	});
	// A new plan or a changed frame: forget what is selected.
	$effect(() => {
		void app.openSerial;
		untrack(() => {
			sel = focusRef = null;
			detailsOpen = false;
		});
	});
</script>

{#snippet toolbar()}
	<WorkloadBar
		zoom={prefs.zoom}
		unit={prefs.unit}
		thresholds={prefs.thresholds}
		onzoom={(z) => zoomTo(z)}
		onunit={(u) => loads.setUnit(u)}
		onthresholds={(t) => loads.setThresholds(t)}
		ontoday={goToday}
		hasToday={todayCol >= 0}
		dimmed={model?.dimmed ?? false}
		selected={selectedLine}
		lines={{ today: lineState(todayMin), status: lineState(statusMin), merged: marks.merged }}
		scope={phone ? 'phone' : 'bar'}
	/>
{/snippet}

{#snippet cellDetailsPane()}
	{#if details}
		{@const row = model?.rows[details.info.row]}
		<CellDetails
			{app}
			{result}
			index={loads.built?.index ?? null}
			{details}
			person={row && !row.group
				? {
						id: row.id,
						name: row.name,
						index: order.get(row.id) ?? details.info.row,
						placeholder: placeholdersOf(app.index).has(row.id),
					}
				: null}
			unit={prefs.unit}
			zoom={prefs.zoom}
			{people}
			{periods}
			place={place === 'panel' ? 'panel' : 'card'}
			note={rebalance.note}
			onclose={() => closeDetails()}
			onperiod={step}
			onmove={moveTask}
			onnudge={nudge}
			onnudgeend={() => nudges.end()}
			onshow={showInGantt}
		/>
	{/if}
{/snippet}

<div
	class="workload"
	bind:this={root}
	role="region"
	tabindex="-1"
	aria-label={W.region}
	data-testid="workload"
	data-zoom={prefs.zoom}
	data-unit={prefs.unit}
	hidden={!active}
>
	<span class="probes" aria-hidden="true"><i bind:clientWidth={namesW}></i></span>
	<div class="main" bind:clientWidth={mainW}>
		<div
			class="scroller"
			bind:this={scroller}
			bind:clientWidth={scrollerW}
			bind:clientHeight={scrollerH}
			{onscroll}
			use:ctrlWheel={{ handler: onZoomWheel }}
		>
			{#if model}
				<div
					class="space"
					style:grid-template-columns="{namesW}px {layout.width}px"
					style:grid-template-rows="{headerH}px {layout.height}px"
					style:--load-names-w="{namesW}px"
					style:--load-header-row="{heat.headerRow}px"
				>
					<div class="head">
						<HeatHeader
							{labels}
							colWidth={layout.colWidth}
							winX={paintWin.x}
							winW={paintWin.w}
							width={layout.width}
							{lines}
						/>
					</div>
					<div class="corner" aria-hidden="true">{phone ? '' : W.people}</div>
					<div class="names">
						<HeatNames
							rows={model.rows}
							first={firstRow}
							last={lastRow}
							rowHeight={heat.rowHeight}
							rowTop={layout.rowTop}
							height={layout.height}
							order={phone ? null : order}
							placeholders={placeholdersOf(app.index)}
							selectedRow={selected?.row ?? null}
							ontoggle={(id) => loads.toggleGroup(id)}
							onperson={(id, focus) => app.openPerson(id, focus)}
						/>
					</div>
					<div class="plot" class:dimmed={model.dimmed} bind:this={plotCell}>
						<HeatPlot
							{model}
							{layout}
							win={paintWin}
							thresholds={prefs.thresholds}
							unit={prefs.unit}
							{heat}
							theme={env.theme}
							dpr={env.dpr}
							{lines}
							{selected}
							focus={focusVisible ? focus : null}
							{gestures}
							shown={active}
						/>
						{#if mirror}
							<HeatGrid
								{mirror}
								{layout}
								{focus}
								{focusNonce}
								{onkey}
								onfocuschange={(inside, c) => {
									focusVisible = inside && showsRing(document.activeElement);
									if (c && model) focusRef = refOf(c);
								}}
							/>
						{/if}
					</div>
					{#if details && place === 'inline' && openRow !== null}
						<div class="under">
							<div
								class="card"
								style:margin-block-start="{(openRow + 1) * heat.rowHeight}px"
								style:inline-size="{scrollerW}px"
								bind:offsetHeight={cardH}
							>
								{@render cellDetailsPane()}
							</div>
						</div>
					{/if}
				</div>
			{:else}
				<p class="scheduling" role="status" data-testid="heat-scheduling">
					<Mark size={44} busy />{W.scheduling}
				</p>
			{/if}
		</div>
		{#if details && place === 'beside'}
			<div class="beside">{@render cellDetailsPane()}</div>
		{/if}
		{#if rebalance.which}
			<WhichTask
				ask={rebalance.which.label}
				tasks={rebalance.which.tasks}
				onchoose={(task) => rebalance.choose(task)}
				oncancel={() => rebalance.cancelWhich()}
			/>
		{/if}
	</div>
	{#if phone}<div class="foot">{@render toolbar()}</div>{/if}
	<p class="sr-only" role="status" aria-live="polite" data-testid="heat-live">{liveText}</p>
	<LazyMount
		when={rebalance.moveAsk !== null}
		load={() => import('../gantt/MovePreferenceDialog.svelte')}
		props={{
			ask: rebalance.moveAsk,
			onanswer: (k: MoveKind | null) => rebalance.answerMove(k),
		}}
		onfail={() => rebalance.answerMove(null)}
	/>
</div>

<style>
	.workload {
		--load-names: 12rem;
		position: relative;
		display: flex;
		flex-direction: column;
		block-size: 100%;
		min-block-size: 0;
		background: var(--color-gantt-surface);
	}
	.workload[hidden] {
		display: none;
	}
	.main {
		position: relative;
		flex: 1 1 0;
		min-block-size: 0;
		display: flex;
	}
	/* The one scroll container: pan on the plot, never chaining to the page. */
	.scroller {
		position: relative;
		flex: 1 1 0;
		min-inline-size: 0;
		min-block-size: 0;
		overflow: auto;
		overscroll-behavior: none;
		-webkit-overflow-scrolling: touch;
	}
	/* As wide as its tracks: a sticky cell only stays in view inside its containing block. */
	.space {
		display: grid;
		position: relative;
		inline-size: max-content;
		min-inline-size: 100%;
	}
	.head {
		grid-area: 1 / 2;
		position: sticky;
		inset-block-start: 0;
		z-index: 6;
		overflow: clip;
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface-header);
	}
	.corner {
		grid-area: 1 / 1;
		position: sticky;
		inset-block-start: 0;
		inset-inline-start: 0;
		z-index: 7;
		box-sizing: border-box;
		display: flex;
		align-items: flex-end;
		padding: 0 8px 6px;
		border-block-end: 1px solid var(--color-gantt-border);
		border-inline-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface-header);
		color: var(--color-gantt-text-faint);
		font-size: 11px;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.names {
		grid-area: 2 / 1;
		position: sticky;
		inset-inline-start: 0;
		z-index: 4;
		background: var(--color-gantt-surface);
	}
	.plot {
		grid-area: 2 / 2;
		position: relative;
		transition: opacity var(--motion-base);
	}
	/* A newer schedule is running: the picture dims, with no rebuild (withDimmed). */
	.plot.dimmed {
		opacity: var(--gantt-dim-opacity);
	}
	.scheduling {
		position: sticky;
		inset-inline-start: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-3);
		margin: 0;
		padding: var(--space-8) var(--gutter);
		color: var(--color-gantt-text-muted);
	}
	.probes {
		position: absolute;
		visibility: hidden;
		pointer-events: none;
	}
	.probes i {
		display: block;
		block-size: 0;
		inline-size: var(--load-names);
	}
	/* A tablet with the room: a column beside the plot. */
	.beside {
		flex: none;
		inline-size: 22rem;
		overflow: auto;
		border-inline-start: 1px solid var(--color-gantt-border);
	}
	/* In the grid: over the names and the plot, in the room the layout keeps under the row. It is as wide
	   as the view and stays there when the grid is scrolled sideways. */
	.under {
		grid-area: 2 / 1 / 3 / 3;
		z-index: 5;
		pointer-events: none;
	}
	.card {
		box-sizing: border-box;
		position: sticky;
		inset-inline-start: 0;
		border-block: 2px solid var(--color-steel);
		background: var(--color-surface);
		pointer-events: auto;
	}
	.foot {
		flex: none;
		border-block-start: 1px solid var(--color-gantt-border);
	}
	@media (max-width: 1023px) {
		.workload {
			--load-names: 10rem;
		}
	}
	@media (max-width: 599px) {
		.workload {
			--load-names: 6rem;
		}
	}
	.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
