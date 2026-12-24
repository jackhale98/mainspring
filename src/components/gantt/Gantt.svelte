<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The read-only Gantt (phase-2.md 8.1, 9): a toolbar and one native scroll container holding a
	grid of four cells, which is what makes scrolling smooth and keeps the header and the task
	column in place with `position: sticky`: the corner and the time header on top, the task list on
	the left (the treegrid, whose header row is the corner), the plot (three canvases) in the
	middle. Rows are virtualised: the task list mounts the rows near the viewport, the canvases
	hold a window of the content (layout.ts).

	The Gantt never changes the schedule or the text. It draws the model built from the newest
	good result (model.ts) and, on a tap or a click, asks the app to select a task, which puts the
	editor cursor on its declaration. Critical path and float: gantt-analysis.svelte.ts (ADR-0007).
	Zoom is on the toolbar, with Ctrl+wheel and a trackpad pinch over the chart, and with + and -
	while the task list has the focus (never Ctrl+plus: that is the browser's own page zoom).

	The direct manipulation of phase-2.md 7.1 (T16) is wired here and lives beside it: the pointer
	events on the chart are `gestures.svelte.ts`, the keys, the link and progress modes and the
	row commands are `interactions.svelte.ts`, a row dragged by its grip is `row-drag.svelte.ts`,
	a person dragged from the people picker is `chip-drag.svelte.ts` (assign mode: `assign-mode.svelte.ts`). Each ends in one action sent to the
	edit dispatcher (`app.edits`); the chart only draws previews and the pending bars it holds.

	The task list is the treegrid (OutlineGrid.svelte, phase-2.md 10.1). It sits in a pane of its
	own beside the chart, and a divider (the text Split view's, SplitDivider.svelte) between them
	sets how wide the pane is (lib/gantt/table.ts; ADR-0008, amendment 2026-11-13). Every column is
	drawn at its natural width and a pane narrower than them scrolls its rows sideways, behind the
	frozen name column, without touching the chart; both panes are cells of the one grid in the one
	scroll container, so they share the vertical scroll and a row is always level with its bar.
	A phone has the name column alone and no divider. The treegrid says aloud what a reschedule
	moved (lib/gantt/announce.ts).

	Frozen like a native app (phase-2.md 9.2): one scroll container, so names and bars share one
	vertical scroll. The corner is fixed, the header moves only sideways, the task column only up
	and down, all by `position: sticky` on the compositor; nothing repaints per scroll event, only
	when the window leaves its overscan (layout.ts). No scroll chains to the page.

	The filter by person and flag (filter.ts, gantt-filter.svelte.ts; phase-3.md "Amendments from
	T19") narrows the rows the model is built from to the matches and their ancestors. It is a view
	state: it keeps its own collapsed set while it is on, switches the row grips off, and clearing it
	restores the tree as it was left. The Filter pill is in the toolbar (FilterControl.svelte).

	Text to visual (phase-2.md 6.10): when the cursor in the text moves into another task, the app
	asks the chart to follow (`app.selection.follow`) and it scrolls that row and bar into view
	(lib/gantt/follow.ts), without taking the focus.

	Over 400 lines on purpose: this one component owns the scroll container, the zoom and the sticky
	grid, and they only work together; splitting them would spread one invariant over two files.
	The manipulation wiring (the block after `markers`) is derived state of the same model, layout
	and selection, so it stays beside them; the logic is in the classes named above and lib/gantt.

	Zoom is one step: the scale and the scroll offset are set together, so a single paint follows.
	A continuous Ctrl+wheel zoom first stretches the canvases with a CSS transform about the point
	under the pointer, and paints once when the wheel has been still for a moment.
-->
<script lang="ts">
	import { showsRing } from '../../lib/ui/input-modality';
	import { flushSync, onMount, tick, untrack } from 'svelte';
	import { createTimeZoneHost } from '../../engine/timezone';
	import { shownScenario } from '../../lib/schedule/finish';
	import { RescheduleAnnouncer } from '../../lib/gantt/announce';
	import {
		DEFAULT_COLUMNS,
		extrasRem,
		numberColumnRem,
		shownColumns,
		type TableFit,
	} from '../../lib/gantt/columns';
	import { sizingOf, tableYear } from '../../lib/gantt/grid';
	import { scenarioChain } from '../../lib/schedule/scenarios';
	import { NO_LINE, describeRowParts } from '../../lib/gantt/describe';
	import { resolveLinks } from '../../lib/gantt/links';
	import {
		OVERSCAN_ROWS,
		OVERSCAN_X,
		createLayout,
		metricsFor,
		paintWindow,
		revealTop,
		scaleFor,
		type PaintWindow,
	} from '../../lib/gantt/layout';
	import { followOffsets } from '../../lib/gantt/follow';
	import { markerState } from '../../lib/gantt/markers';
	import { buildGanttModel, todayOf } from '../../lib/gantt/model';
	import { measureFor } from '../../lib/gantt/paint/canvas';
	import {
		DEFAULT_ZOOM,
		ZOOM_PRESETS,
		clampZoom,
		nearestLevel,
		zoomForKey,
		type ZoomLevel,
	} from '../../lib/gantt/scale';
	import {
		clampTableRatio,
		columnsFit,
		defaultTableRatio,
		leastTableWidth,
		tableLimits,
		tableWidth,
	} from '../../lib/gantt/table';
	import { ticksFor } from '../../lib/gantt/ticks';
	import { memoZones } from '../../lib/gantt/zones';
	import type { AppState } from '../../lib/state/app.svelte';
	import { gestureStrings, strings } from '../../lib/strings';
	import { ctrlWheel } from './ctrl-wheel';
	import { copyImage } from '../../lib/export/clipboard';
	import { paintBars } from '../../lib/gantt/paint/bars';
	import { markerLines, paintGrid } from '../../lib/gantt/paint/grid';
	import { paintHeader } from '../../lib/gantt/paint/header';
	import { paintOverlay } from '../../lib/gantt/paint/overlay';
	import { createManipulation } from './manipulation.svelte';
	import { installHookLazily } from '../../lib/state/hook-params';
	import type { MoveKind } from '../../lib/gantt/intents';
	import LazyMount from '../app/LazyMount.svelte';
	import { ZoomPreview } from './zoom-preview';
	import { GanttAnalysis } from './gantt-analysis.svelte';
	import { GanttEnv } from './gantt-env.svelte';
	import SplitDivider from '../app/SplitDivider.svelte';
	import { canAddSubtask } from '../../lib/gantt/add-task';
	import EmptyState from '../app/EmptyState.svelte';
	import GanttToolbar from './GanttToolbar.svelte';
	import OutlineGrid from './OutlineGrid.svelte';
	import TimeHeader from './TimeHeader.svelte';
	import Timeline from './Timeline.svelte';

	interface Props {
		app: AppState;
		/** A phone: the name column alone, and no divider. */
		phone?: boolean;
		/** The divider's stored position (the table's share of the width); null follows the default. */
		tableRatio?: number | null;
		ontable?: (ratio: number) => void;
		/** A drag or a key press on the divider ended: the place to remember it. */
		ontablecommit?: () => void;
		/** Brings the editor on screen, for the empty state's "write them in Text"; none in Split. */
		ontext?: (() => void) | undefined;
		/** Whether the Gantt is the view on screen: a hidden one (Text, a People view) ends assign mode. */
		active?: boolean;
	}
	let {
		app,
		phone = false,
		tableRatio = null,
		ontable,
		ontablecommit,
		ontext,
		active = true,
	}: Props = $props();

	const zones = memoZones(createTimeZoneHost());
	const env = new GanttEnv();
	let root: HTMLDivElement | undefined = $state();
	let scroller: HTMLDivElement | undefined = $state();
	let space: HTMLDivElement | undefined = $state();
	let pxPerDay = $state(ZOOM_PRESETS[DEFAULT_ZOOM]);
	let scrollLeft = $state(0);
	let scrollTop = $state(0);
	/** Whether the focused row's bar is ringed: the focus came by the keyboard (lib/ui/input-modality.ts). */
	let ringFocus = $state(false);
	let scrollerW = $state(0);
	let scrollerH = $state(0);
	/** Probes: the name column's own width, the divider's, and a rem, in px. */
	let nameColW = $state(0);
	let dividerW = $state(0);
	let remPx = $state(16);
	let hoverRow = $state<number | null>(null);
	/** The plot's grid cell: content x = client x minus its left (the gestures' origin). */
	let plotCell: HTMLDivElement | undefined = $state();
	let grid: OutlineGrid | undefined = $state();
	/** The task pill's height while it shows (a phone floats it over the chart's foot). */
	let pillH = $state(0);
	const critical = new GanttAnalysis();

	// Rows from the outline joined with a good result (gantt-analysis picks which; never computed
	// here). Links come from the engine's result while it describes the text, else from the text.
	critical.watch(() => app.run?.lastGood?.result ?? null);
	const result = $derived(critical.result);
	const current = $derived(
		!!app.run?.lastGood &&
			app.run.lastGood.result === result &&
			app.run.lastGood.workspaceVersion === app.run.indexVersion &&
			!app.run.outdated,
	);
	// Status marks beside the names (ADR-0029), put into the grid's cells by the status code.
	$effect(() => {
		if (result?.journal) void import('../status/gantt-marks.svelte').then((m) => m.paintMarks(app));
	});

	// The filter by person and flag (filter.ts, phase-3.md "Amendments from T19"): which rows show, and the
	// flags and people to choose from. A view state; the text and the schedule are untouched. Its
	// logic is fetched the first time a filter is on or its panel is open (the first-load JS budget),
	// so a filter set before then (T18's "Show in Gantt") shows for a moment as the whole tree.
	// svelte-ignore state_referenced_locally
	const filter = app.ganttFilter;
	/** Whether the filter's panel is open: the flags are read from the index only when they are wanted. */
	let filterOpen = $state(false);
	let lib = $state.raw<typeof import('../../lib/gantt/filter') | null>(null);
	/** The filter's code could not be fetched: the chart says so, with Retry, rather than claim a filter. */
	let libFailed = $state(false);
	$effect(() => {
		if (lib || libFailed || !(filter.active || filterOpen)) return;
		import('../../lib/gantt/filter').then(
			(m) => (lib = m),
			() => (libFailed = true),
		);
	});
	const flagsOf = $derived(
		lib && app.index && app.workspace && (filter.flag !== null || filterOpen)
			? lib.taskFlags(
					{
						tasks: app.index.tasks,
						references: app.index.references,
						includes: app.workspace.snapshot().includes,
					},
					result,
				)
			: new Map<string, ReadonlySet<string>>(),
	);
	const flagList = $derived(lib && filterOpen ? lib.flagChoices(app.outline.tasks, flagsOf) : []);
	const filterView = $derived(
		lib?.applyFilter(app.outline.tasks, filter.value, {
			flags: flagsOf,
			ofPerson:
				filter.person === null ? new Set<string>() : lib.tasksOfPerson(result, filter.person),
		}) ?? null,
	);
	const model = $derived.by(() => {
		const scenario = result ? shownScenario(result) : null;
		return buildGanttModel({
			nodes: app.outline.tasks,
			// A filter opens what it finds; the tree as it was left comes back when it is cleared.
			collapsed: filterView ? filter.collapsed : app.collapsed,
			filter: filterView,
			result,
			dimmed: app.run?.outdated ?? false,
			links: resolveLinks({
				sites: app.index?.dependencies ?? [],
				result,
				scenario,
				current,
			}),
			analysis: critical.drawn,
			reference: app.scenarios.reference,
			zones,
		});
	});

	// The filter changed: the selected row stays in view if it still shows, else the chart goes to the top.
	let filterSig: string | null = null;
	$effect(() => {
		const sig = `${filter.person}\n${filter.flag}`;
		const before = filterSig;
		filterSig = sig;
		if (before === null || before === sig) return;
		untrack(() => void settleAfterFilter());
	});
	async function settleAfterFilter(): Promise<void> {
		await tick();
		const i = model.rowOf.get(app.selectedRow ?? '');
		if (i !== undefined) await revealRow(i);
		else if (scroller) scrollTop = scroller.scrollTop = 0;
	}

	// The inspector reads what is drawn: the model, the result and its analysis as one pair.
	$effect(() => {
		app.inspector.view = { model, result, analysis: critical.shown.analysis, current };
	});

	/** The # column's width: room for the digits of the last row's number (every task counts). */
	const numberRem = $derived(numberColumnRem(model.rowInfo.size));
	/** The dates in the table leave the status date's year out, and their columns are as wide as they need. */
	const table = $derived(tableYear(model));
	const sizes = $derived({ numberRem, dateRem: table.dateRem });
	/** The shown scenario and its parents: which of a task's `effort` statements applies. */
	const chain = $derived(scenarioChain(model.project, model.scenario));
	const tableSpace = $derived({
		ganttPx: scrollerW,
		dividerPx: dividerW,
		leastPx: leastTableWidth(remPx, numberRem),
	});
	/** What the divider can reach: the pane is never narrower than its least (table.ts). */
	const limits = $derived(tableLimits(tableSpace));
	const defaultRatio = $derived(
		defaultTableRatio(scrollerW, nameColW + extrasRem(DEFAULT_COLUMNS, sizes) * remPx, dividerW),
	);
	const ratio = $derived(clampTableRatio(tableRatio ?? defaultRatio, limits));
	/** The table pane's width, and where the chart starts (past the divider). */
	const tableW = $derived(phone ? nameColW : tableWidth({ ...tableSpace, ratio }));
	const chartLeft = $derived(tableW + (phone ? 0 : dividerW));
	// A pane too narrow for a name and a column beside it is the name column alone, as on a phone:
	// the name fills the pane (clipped with an ellipsis) and the other cells are not drawn.
	// The row number stays with it (polish item 16, as MS Project keeps the ID); a phone has the name only.
	const numberPx = $derived(numberRem * remPx);
	const fit = $derived<TableFit>(
		phone ? 'phone' : columnsFit(tableW, nameColW + numberPx, remPx) ? 'full' : 'narrow',
	);
	const nameAlone = $derived(fit !== 'full');
	const columnsShown = $derived(shownColumns(fit));
	const naturalW = $derived(nameAlone ? tableW : nameColW + extrasRem(columnsShown, sizes) * remPx);

	// The divider is dragged at the pointer's rate: one update per frame is all that is drawn.
	let tableNext: number | null = null;
	let tableFrame = 0;
	function flushTable(): void {
		tableFrame = 0;
		if (tableNext === null) return;
		const next = tableNext;
		tableNext = null;
		ontable?.(next);
	}
	function moveTable(next: number): void {
		tableNext = next;
		if (tableFrame === 0) tableFrame = requestAnimationFrame(flushTable);
	}
	function commitTable(): void {
		if (tableFrame !== 0) cancelAnimationFrame(tableFrame);
		flushTable();
		ontablecommit?.();
	}

	// What a reschedule moved, for the treegrid's live region (announce.ts forgets the last result
	// when there is none, so a new plan is not compared with the old one).
	let announcement = $state('');
	const announcer = new RescheduleAnnouncer();
	$effect(() => {
		const next = result;
		untrack(() => {
			const text = announcer.next(next);
			if (text !== null) announcement = text;
		});
	});

	const metrics = $derived(metricsFor(env.theme, env.coarse));
	const scale = $derived(scaleFor(model, pxPerDay, metrics));
	const viewW = $derived(Math.max(0, scrollerW - chartLeft));
	const viewH = $derived(Math.max(0, scrollerH - metrics.headerHeight));
	// The layout reserves where the names are (labels.ts) with a scratch canvas set in the theme's
	// fonts. It does not depend on the width of the view, so that dragging the divider never builds
	// it again: the content is at least as wide as the view where that is applied (`contentW`).
	const measure = $derived(measureFor(env.theme));
	const layout = $derived(createLayout(model, scale, metrics, 0, measure));
	const contentW = $derived(Math.max(viewW, layout.width));
	// The canvases are painted for the widest the chart can be (the pane at its least), so that
	// dragging the divider moves the table over and off a painted chart and repaints nothing.
	const paintViewW = $derived(
		phone ? viewW : Math.max(viewW, scrollerW - tableWidth({ ...tableSpace, ratio: 0 }) - dividerW),
	);

	let paintWin = $state.raw<PaintWindow>({ x: 0, y: 0, w: 0, h: 0 });
	$effect(() => {
		const prev = untrack(() => paintWin);
		const next = paintWindow(
			{ x: scrollLeft, y: scrollTop, w: paintViewW, h: viewH },
			{ w: contentW, h: layout.height },
			{ overscanX: OVERSCAN_X, overscanY: OVERSCAN_ROWS * metrics.rowHeight },
			prev,
		);
		if (next !== prev) paintWin = next;
	});

	// Rows the task list mounts: primitives, so it updates only when a row boundary is crossed.
	const firstRow = $derived(Math.max(0, Math.floor(scrollTop / metrics.rowHeight) - OVERSCAN_ROWS));
	const lastRow = $derived(
		Math.min(model.rows.length, Math.ceil((scrollTop + viewH) / metrics.rowHeight) + OVERSCAN_ROWS),
	);

	const ticks = $derived(
		model.calendar
			? ticksFor(model.calendar, scale.m(paintWin.x), scale.m(paintWin.x + paintWin.w), pxPerDay)
			: null,
	);
	const selectedRow = $derived(model.rowOf.get(app.selectedTask ?? '') ?? null);
	/** The row to highlight: the task's, or the selected link's successor's (selection.svelte.ts). */
	const highlightRow = $derived(model.rowOf.get(app.selectedRow ?? '') ?? null);
	const selected = $derived(describeRowParts(model, selectedRow));
	const hover = $derived(
		hoverRow !== null && hoverRow !== selectedRow ? describeRowParts(model, hoverRow) : NO_LINE,
	);

	/** The clock stays out of the model: a tick of it must not rebuild the rows (model.ts). */
	const today = $derived(todayOf(model.project, env.nowMs));
	const markers = $derived(markerState(model, scale.m(0), today));

	// --- Direct manipulation (phase-2.md 7.1 to 7.3, 10.2; T16), assembled in manipulation.svelte.ts
	/** What the Gantt says aloud (the treegrid's live region): a new sentence is spoken once. */
	let flip = false;
	function announce(text: string): void {
		flip = !flip;
		announcement = flip ? text : `${text}\u200b`;
	}

	/** Zooms about a viewport x (a pinch): shown at once, painted when the fingers pause. */
	function pinchTo(target: number, clientX: number): void {
		if (!scroller) return;
		const x = clientX - scroller.getBoundingClientRect().left - chartLeft;
		zoomPreview.step(clampZoom(target), Math.max(0, x));
	}

	// svelte-ignore state_referenced_locally
	const m = createManipulation({
		app,
		model: () => model,
		layout: () => layout,
		metrics: () => metrics,
		result: () => result,
		shown: () => critical.shown,
		zones,
		selectedRow: () => selectedRow,
		scroller: () => scroller,
		plotCell: () => plotCell,
		grid: () => grid,
		chartLeft: () => chartLeft,
		announce,
		revealRow,
		goToday,
		select: selectRow,
		zoom: () => zoomPreview.target ?? pxPerDay,
		zoomTo: pinchTo,
		hover: (r) => (hoverRow = r),
	});
	const interactions = m.interactions;
	const links = interactions.links;
	// Both modes are for the chart on screen: Text or a People view hides it, and they end.
	$effect(() => {
		if (active) return;
		m.assignMode.end();
		untrack(() => links.end());
	});
	/**
	 * What the filter is, said over the task table while it is on ("Dev 1 \u00b7 flag key \u00b7 5 tasks"),
	 * and the live region that says it again after each change. Before the filter's code arrives the
	 * count is unknown; if it never does, this says so and offers Retry.
	 */
	const filterSummary = $derived(
		strings.gantt.filter.summary(
			filter.person === null
				? null
				: (m.people.find((p) => p.id === filter.person)?.name ?? filter.person),
			filter.flag,
		),
	);
	const filterNote = $derived(
		!filter.active
			? ''
			: libFailed
				? strings.gantt.filter.failed(filterSummary)
				: strings.gantt.filter.note(filterSummary, filterView?.matched.size ?? null),
	);

	// End-to-end tests only, with ?hooks=gantt: the hook's module is fetched only then (test-hook.ts).
	onMount(() => {
		const params = new URLSearchParams(location.search);
		return installHookLazily(params, 'gantt', () =>
			import('./test-hook').then((m) =>
				m.installGanttHook(params, () => ({
					model,
					result,
					layout,
					origin: plotCell?.getBoundingClientRect() ?? { left: 0, top: 0 },
					pxPerDay,
					scroller,
				})),
			),
		);
	});

	/**
	 * The "More actions" menu's exports (phase-4.md 18.20): the picture of what the chart shows now
	 * and the tasks as CSV. Their code is fetched when the menu opens (or on the first choice) and by
	 * no first load (lib/export/run-export.ts). The picture's clipboard write is started here, in the
	 * click itself, with a promise of the picture: Safari allows it nowhere later (clipboard.ts).
	 */
	type ExportLib = typeof import('../../lib/export/run-export');
	let exportChunk: Promise<ExportLib> | null = null;
	function exportLib(): Promise<ExportLib> {
		return (exportChunk ??= import('../../lib/export/run-export').catch((error: unknown) => {
			exportChunk = null;
			throw error;
		}));
	}
	function exportAs(kind: 'png' | 'csv'): void {
		const shown = result;
		if (!shown) return;
		const lib = exportLib();
		const say = (message: string, sticky?: boolean): void => app.edits?.say(message, sticky);
		const request = {
			plan: shown.project?.name || app.planLabel,
			phone: env.coarse,
			say,
			picture: () => ({
				paint: { paintGrid, paintBars, paintOverlay, paintHeader, markerLines, ticksFor },
				model,
				layout,
				theme: env.theme,
				pxPerDay,
				scrollLeft,
				scrollTop,
				viewW,
				viewH,
				namesW: nameColW,
				todayMin: today,
			}),
			tasks: () => ({
				result: shown,
				scenario: model.scenario,
				chain,
				symbol: (id: string) => app.index?.tasks.get(id),
			}),
		};
		const png = kind === 'png' ? lib.then((l) => l.renderPicture(request)) : null;
		png?.catch(() => undefined);
		const copying = png && copyImage(png);
		lib.then(
			(l) => l.runExport(kind, request, png, copying),
			() => {
				say(
					navigator.onLine === false
						? gestureStrings.row.exportOffline
						: gestureStrings.row.exportReload,
					true,
				);
			},
		);
	}

	function onscroll(): void {
		if (!scroller) return;
		scrollLeft = scroller.scrollLeft;
		scrollTop = scroller.scrollTop;
		m.gestures.scrolled();
	}

	/**
	 * Sets the zoom so that `anchorMin` stays `anchorX` pixels from the left of the view. The scale
	 * and the scroll offset change in one flush, then the scroller is told: one render and one
	 * paint, not a paint at the new scale with the old offset and another after the scroll.
	 */
	function applyZoom(target: number, anchorMin: number, anchorX: number): void {
		const next = clampZoom(target);
		if (!scroller) return;
		const to = scaleFor(model, next, metrics);
		const width = Math.max(viewW, Math.ceil(to.x(model.endMin)));
		const left = Math.max(0, Math.min(width - viewW, Math.round(to.x(anchorMin) - anchorX)));
		flushSync(() => {
			pxPerDay = next;
			scrollLeft = left;
		});
		scroller.scrollLeft = left;
		zoomPreview.settled();
	}

	// Zoom shows at once and paints later (zoom-preview.ts).
	const zoomPreview = new ZoomPreview({
		space: () => space,
		zoom: () => pxPerDay,
		minuteAt: (x) => scale.m(scrollLeft + x),
		contentX: (x) => scrollLeft + x,
		clamp: clampZoom,
		commit: (target, anchorMin, anchorX) => applyZoom(target, anchorMin, anchorX),
	});

	function zoomBy(next: number): void {
		const target = clampZoom(next);
		if (target === (zoomPreview.target ?? pxPerDay)) return;
		zoomPreview.step(target, viewW / 2);
	}

	function onZoomWheel(e: WheelEvent): void {
		if (!scroller) return;
		const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
		const x = Math.max(0, e.clientX - scroller.getBoundingClientRect().left - chartLeft);
		zoomPreview.wheel(e.deltaY * unit, x);
	}

	function goToday(): boolean {
		if (markers.target === null || !scroller) return false;
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
		scroller.scrollTo({
			left: Math.max(0, scale.x(markers.target) - viewW / 2),
			behavior: reduce ? 'auto' : 'smooth',
		});
		return true;
	}

	/** Scrolls a row into view below the sticky header. */
	async function revealRow(index: number): Promise<void> {
		if (!scroller) return;
		scroller.scrollTop = revealTop(index, metrics.rowHeight, scroller.scrollTop, viewH);
		scrollTop = scroller.scrollTop;
		await tick();
	}

	// Text to visual (phase-2.md 6.10): the cursor moved into another task in the text. Its row and
	// bar scroll into view, without taking the focus. The request is read once, when the chart is
	// on screen (a hidden chart has no height) and its row exists; a selection from a visual or a
	// newer one replaces it (selection.svelte.ts).
	let followed = 0;
	$effect(() => {
		const f = app.selection.follow;
		if (!f || f.nonce === followed || !scroller || viewH <= 0) return;
		// A row that is not there yet (a task just added, its index not in) keeps the request.
		const i = model.rowOf.get(f.key);
		if (i === undefined) return;
		followed = f.nonce;
		untrack(() => followRow(i));
	});
	function followRow(index: number): void {
		const row = model.rows[index];
		if (!scroller || !row) return;
		const bar =
			row.start !== null && row.end !== null
				? { x0: scale.x(row.start), x1: scale.x(row.end) }
				: null;
		const to = followOffsets({
			row: index,
			rowHeight: metrics.rowHeight,
			top: scroller.scrollTop,
			left: scroller.scrollLeft,
			viewW,
			viewH,
			bar,
		});
		scroller.scrollTop = to.top;
		scroller.scrollLeft = to.left;
		scrollTop = scroller.scrollTop;
		scrollLeft = scroller.scrollLeft;
	}

	// The panel opened beside the chart: the bar that was clicked stays in view.
	let paneW = 0;
	$effect(() => {
		const lost = paneW - scrollerW;
		paneW = scrollerW;
		if (lost > 0) untrack(() => keepBar(lost));
	});
	function keepBar(lost: number): void {
		const row = selectedRow === null ? null : model.rows[selectedRow];
		if (!scroller || !row || row.start === null || row.end === null || viewW <= 0) return;
		const x0 = scale.x(row.start);
		const from = scroller.scrollLeft + viewW;
		if (x0 < from || x0 >= from + lost) return;
		const bar = { x0, x1: scale.x(row.end) };
		const { left } = followOffsets({
			row: 0,
			rowHeight: metrics.rowHeight,
			top: 0,
			left: scroller.scrollLeft,
			viewW,
			viewH,
			bar,
		});
		scroller.scrollLeft = left;
		scrollLeft = scroller.scrollLeft;
	}

	/**
	 * A tap or click on a task (`drop`: the selection after a drag ended). Sheet layouts select on
	 * a first tap and open the details on a tap on the selected task (`InspectorState.tap`); a drop
	 * counts as a first tap, so it never opens the sheet.
	 */
	function selectRow(index: number, drop = false): void {
		const row = model.rows[index];
		if (!row) return;
		selectKey(row.key, drop);
	}

	function selectKey(key: string, drop = false): void {
		const already = !drop && app.selectedRow === key;
		app.selectTask(key);
		if (app.inspector.tap(already)) return;
		// Said once the tap's handler is done: Enter on a row opens the details right after this.
		queueMicrotask(() => {
			if (app.inspector.sheet) return;
			const name = model.rows.find((r) => r.key === key)?.name;
			if (name !== undefined) announce(strings.grid.tapAgain(name));
		});
	}

	/** + and - zoom while the task list has the focus; Ctrl+plus is the browser's (zoomForKey). */
	function onkeydown(event: KeyboardEvent): void {
		if (!(event.target instanceof Element) || !event.target.closest('[role="treegrid"]')) return;
		const target = zoomForKey(event, zoomPreview.target ?? pxPerDay);
		if (target === null) return;
		event.preventDefault();
		zoomBy(target);
	}

	onMount(() => {
		const stop = root ? env.attach(root) : () => undefined;
		return () => {
			stop();
			if (tableFrame !== 0) cancelAnimationFrame(tableFrame);
			zoomPreview.dispose();
		};
	});
</script>

<svelte:window onkeydown={(e) => m.onWindowKey(e)} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="gantt"
	bind:this={root}
	role="region"
	aria-label={strings.gantt.region}
	data-testid="gantt"
	data-zoom={nearestLevel(pxPerDay)}
	style:--gantt-pill-h={pillH > 0 ? `${pillH}px` : undefined}
	{onkeydown}
>
	<span class="probes" aria-hidden="true">
		<i bind:clientWidth={nameColW}></i><u bind:clientWidth={dividerW}></u><b
			bind:clientWidth={remPx}
		></b>
	</span>
	<GanttToolbar
		{phone}
		{pxPerDay}
		{selected}
		{hover}
		hasMarker={markers.target !== null}
		lines={markers}
		dimmed={model.dimmed}
		critical={critical.chip}
		onlevel={(level: ZoomLevel) => zoomBy(ZOOM_PRESETS[level])}
		ontoday={goToday}
		oncritical={() => critical.toggle()}
		people={env.coarse || app.readOnly
			? undefined
			: {
					people: m.people,
					booked: m.booked,
					hasTask: m.hasTask,
					drag: m.chips,
					recent: m.recentPeople,
					assigning: m.assigning,
					onpick: (p) => m.pick(p),
					onpickkey: (p) => m.pickByKey(p),
					ondone: () => m.endAssign(),
				}}
		add={app.readOnly
			? undefined
			: {
					hasSelection: app.selectedTask !== null,
					canSubtask: canAddSubtask(app.outline.byKey, app.selectedTask),
					onadd: (mode) => m.addTask(mode),
				}}
		filter={{
			people: m.people,
			flags: flagList,
			person: filter.person,
			flag: filter.flag,
			matches: filterView?.matched.size ?? null,
			failed: libFailed,
			onretry: () => (libFailed = false),
			onopen: (open) => (filterOpen = open),
			onperson: (id) => filter.setPerson(id),
			onflag: (f) => filter.setFlag(f),
			onclear: () => filter.clear(),
		}}
		rowActions={m.rowActions}
		exports={{
			png: !model.scheduled
				? gestureStrings.row.exportWait
				: model.rows.length > 0 && viewW > 0 && viewH > 0
					? null
					: gestureStrings.row.exportEmpty,
			csv: result !== null ? null : gestureStrings.row.exportWait,
			onexport: exportAs,
			prefetch: () => void exportLib().catch(() => undefined),
		}}
		onbaseline={() => app.scenarios.manage()}
		onpill={(h) => (pillH = h)}
	/>
	<!-- Link mode (R3): what to do, and the way out for a pointer that has no Escape. It floats
	     over the top of the chart (a zero-height anchor), so entering the mode moves nothing. -->
	<div class="banner-anchor">
		{#if links.state && links.state.via !== 'drag'}
			<div class="banner" role="status" data-testid="link-banner">
				<span>{gestureStrings.link.banner(links.state.name)}</span>
				<button
					type="button"
					onclick={() => links.cancel()}
					aria-label={gestureStrings.link.cancelLabel}
				>
					{gestureStrings.link.cancel}
				</button>
			</div>
		{/if}
	</div>
	{#if model.rows.length === 0}
		{#if app.emptyPlan}
			<EmptyState {app} onadd={() => m.addTask('after')} {ontext} />
		{:else if filterView}
			<div class="empty filtered" data-testid="filter-empty">
				<p>{strings.gantt.filter.empty}</p>
				<button type="button" onclick={() => filter.clear()}>{strings.gantt.filter.clear}</button>
			</div>
		{:else}
			<p class="empty">{app.phase === 'ready' ? strings.gantt.noTasks : strings.topBar.loading}</p>
		{/if}
	{:else}
		<div
			class="scroller"
			bind:this={scroller}
			bind:clientWidth={scrollerW}
			bind:clientHeight={scrollerH}
			{onscroll}
			use:ctrlWheel={{ handler: onZoomWheel }}
		>
			<div
				class="space"
				bind:this={space}
				style:grid-template-columns="{tableW}px {phone ? 0 : dividerW}px {contentW}px"
				style:grid-template-rows="{metrics.headerHeight}px {layout.height}px"
			>
				<div class="head" style:--gantt-names="{chartLeft}px">
					<TimeHeader
						{model}
						{layout}
						win={paintWin}
						{ticks}
						theme={env.theme}
						dpr={env.dpr}
						todayMin={today}
						{scrollLeft}
					/>
				</div>
				<div class="names" class:alone={phone}>
					<!-- Over the empty band of the table's header, level with the year row: a zero-height
					     sticky anchor, so it stays in view and moves nothing. -->
					<div class="filter-anchor">
						<div class="filter-line">
							<p class="filter-note" role="status" data-testid="filter-note" title={filterNote}>
								{filterNote}
							</p>
							{#if libFailed && filter.active}
								<button type="button" onclick={() => (libFailed = false)}>
									{strings.gantt.filter.retry}
								</button>
							{/if}
						</div>
					</div>
					<OutlineGrid
						{model}
						outline={app.outline.byKey}
						analysis={critical.shown.analysis}
						sizing={(id) => sizingOf(app.index?.tasks.get(id), chain)}
						shown={columnsShown}
						{sizes}
						year={table.year}
						naturalWidth={naturalW}
						nameWidth={fit === 'narrow' ? tableW - numberPx : undefined}
						first={firstRow}
						last={lastRow}
						rowHeight={metrics.rowHeight}
						headerHeight={metrics.headerHeight}
						page={Math.max(1, Math.floor(viewH / metrics.rowHeight) - 1)}
						selectedKey={app.selectedRow}
						{announcement}
						pending={m.pendingKeys}
						bind:this={grid}
						renaming={interactions.renaming}
						onrename={(k) => interactions.startRename(k)}
						dblclickRenames={!app.inspector.secondTapOpens}
						onrenamed={(k, n) => void interactions.finishRename(k, n)}
						oncancelrename={() => interactions.cancelRename()}
						onkeycmd={(e, k) => interactions.key(e, k)}
						onfocusrow={(k) => {
							// The bar's focus ring follows the row's: a keyboard's, not a tap's.
							ringFocus = k !== null && showsRing(document.activeElement);
							m.focusKey = k;
							interactions.focusMoved(k);
						}}
						rowDrag={filterView ? undefined : m.rowDrag}
						ontoggle={(k) => (filterView ? filter.toggle(k) : app.toggleNode(k))}
						onselect={(k) => selectKey(k)}
						onopen={() => app.inspector.focus()}
						onreveal={revealRow}
					/>
				</div>
				{#if !phone}
					<!-- The divider spans both rows; its handle stays at the middle of the view. -->
					<div class="divide" style:inset-inline-start="{tableW}px">
						<div class="stick" style:block-size="{scrollerH}px">
							<SplitDivider
								axis="col"
								value={ratio}
								container={scroller}
								onchange={moveTable}
								oncommit={commitTable}
								{limits}
								label={strings.panels.tableDivider}
								firstName={strings.panels.dividerTable}
							/>
						</div>
					</div>
				{/if}
				<div class="plot" style:--gantt-names="{chartLeft}px" bind:this={plotCell}>
					<Timeline
						{model}
						{layout}
						win={paintWin}
						{ticks}
						theme={env.theme}
						dpr={env.dpr}
						selectedRow={highlightRow}
						todayMin={today}
						{viewW}
						{contentW}
						gestures={m.gestures}
						handles={m.selectedHandles}
						pending={m.pendingGhosts}
						link={links.state}
						selectedLink={m.selectedLinkIndex}
						focusRow={ringFocus ? m.focusRow : null}
						within={{ left: scrollLeft, right: scrollLeft + viewW }}
						palette={m.paletteView}
					/>
				</div>
			</div>
			<!-- Room to scroll the last rows above the details sheet (inspector, WCAG 2.4.11). -->
			<div class="inset" aria-hidden="true" style:block-size="{app.inspector.sheetHeight}px"></div>
		</div>
	{/if}
	<LazyMount
		when={interactions.actor.ask !== null}
		load={() => import('./MovePreferenceDialog.svelte')}
		props={{
			ask: interactions.actor.ask,
			onanswer: (k: MoveKind | null) => interactions.actor.answer(k),
		}}
		onfail={() => interactions.actor.answer(null)}
	/>
</div>

<style>
	.gantt {
		/* The toolbar's floating pills answer to the chart's own width (Split makes it narrow). */
		container: gantt / inline-size;
		/* The name column's own width, the divider's, and the frozen region: the table's pane and
		   the divider, set by the script from the divider's position. */
		--gantt-name-col: var(--size-gantt-names);
		--gantt-divider-w: var(--gap-panel);
		--gantt-names: calc(var(--gantt-name-col) + var(--gantt-divider-w));
		position: relative;
		display: flex;
		flex-direction: column;
		min-block-size: 0;
		block-size: 100%;
		background: var(--color-gantt-surface);
	}
	/* Link mode's banner floats over the top of the chart, with the way out for a finger. */
	.banner-anchor {
		flex: none;
		position: relative;
		z-index: 8;
		block-size: 0;
	}
	.banner {
		position: absolute;
		inset-inline: 0;
		inset-block-start: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) 14px;
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-accent);
		color: var(--color-gantt-accent-text);
		font-size: var(--text-sm);
	}
	.banner button {
		min-block-size: 32px;
		padding-inline: var(--space-3);
		border: 1px solid currentColor;
		border-radius: 999px;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.banner button:focus-visible {
		outline: 3px solid var(--color-gantt-accent-text);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.banner button {
			min-block-size: var(--size-tap);
		}
	}
	.empty {
		margin: 0;
		padding: var(--space-6) var(--gutter);
		color: var(--color-gantt-text-muted);
	}
	/* Nothing matches the filter: the message, and the way out. */
	.empty.filtered {
		display: grid;
		justify-items: start;
		gap: var(--space-3);
	}
	.empty.filtered p {
		margin: 0;
	}
	.empty.filtered button {
		min-block-size: 32px;
		padding-inline: var(--space-4);
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: 999px;
		background: var(--color-gantt-chip);
		color: var(--color-gantt-text);
		font: inherit;
		cursor: pointer;
	}
	.empty.filtered button:focus-visible {
		outline: 2px solid var(--color-gantt-accent);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.empty.filtered button {
			min-block-size: var(--size-tap);
		}
	}
	/* The one scroll container: pan on the chart, never chaining to the page. */
	.scroller {
		position: relative;
		flex: 1 1 0;
		min-block-size: 0;
		overflow: auto;
		overscroll-behavior: none;
		-webkit-overflow-scrolling: touch;
	}
	/* As wide as its tracks, not as the scroller: a sticky cell (task column, corner) only stays in
	   view inside its containing block, and a grid narrower than its tracks ended that block at
	   the first screenful, pushing the names off at the far right. */
	.space {
		display: grid;
		position: relative;
		inline-size: max-content;
		min-inline-size: 100%;
	}
	/* The header sticks to the top and moves only sideways; the corner (the task list's header
	   row) is frozen both ways, inside the treegrid. `clip`, not `hidden`: the month labels inside
	   are sticky against the scroller, and a hidden overflow would make this box their scroll
	   container. */
	.head {
		grid-area: 1 / 3;
		position: sticky;
		inset-block-start: 0;
		z-index: 3;
		overflow: clip;
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface-header);
	}
	/* The treegrid: its header row sticks to the top inside it, so it spans both grid rows. */
	.names {
		grid-area: 1 / 1 / 3 / 2;
		position: sticky;
		inset-inline-start: 0;
		z-index: 4;
		background: var(--color-gantt-surface);
	}
	/* The filter's line over the table header (see the markup). */
	.filter-anchor {
		position: sticky;
		inset-block-start: 0;
		z-index: 3;
		block-size: 0;
	}
	.filter-line {
		position: absolute;
		inset-block-start: 6px;
		inset-inline: var(--space-3) var(--space-2);
		display: flex;
		align-items: center;
		gap: var(--space-2);
		pointer-events: none;
	}
	.filter-note {
		flex: 1 1 auto;
		min-inline-size: 0;
		margin: 0;
		overflow: hidden;
		color: var(--color-gantt-text-muted);
		font-size: var(--text-xs);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* A phone's name column is narrow: two lines, so that the count is not cut off. */
	@media (max-width: 599px) {
		.filter-note {
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
			white-space: normal;
			line-height: 1.25;
		}
	}
	.filter-line button {
		flex: none;
		min-block-size: 24px;
		padding-inline: var(--space-2);
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: 999px;
		background: var(--color-gantt-chip);
		color: var(--color-gantt-text);
		font: inherit;
		font-size: var(--text-xs);
		pointer-events: auto;
		cursor: pointer;
	}
	@media (pointer: coarse) {
		.filter-line button {
			min-block-size: var(--size-tap);
		}
	}
	/* Without a divider (a phone), the pane has its own edge. */
	.names.alone {
		border-inline-end: 1px solid var(--color-gantt-border);
	}
	/* The divider: a column of its own between the panes, frozen like the table's pane. */
	.divide {
		grid-area: 1 / 2 / 3 / 3;
		position: sticky;
		z-index: 5;
		border-inline: 1px solid var(--color-gantt-border);
		box-sizing: border-box;
		background: var(--color-gantt-surface);
	}
	.stick {
		position: sticky;
		inset-block-start: 0;
		display: grid;
	}
	.plot {
		grid-area: 2 / 3;
		position: relative;
	}
	/* Three sizeless probes: the script reads the name column, the divider and a rem, in px. */
	.probes {
		position: absolute;
		visibility: hidden;
		pointer-events: none;
	}
	.probes i,
	.probes u,
	.probes b {
		display: block;
		block-size: 0;
	}
	.probes i {
		inline-size: var(--gantt-name-col);
	}
	.probes u {
		inline-size: var(--gantt-divider-w);
		text-decoration: none;
	}
	.probes b {
		inline-size: 1rem;
	}
	@media (max-width: 1023px) {
		.gantt {
			--gantt-name-col: 14rem;
		}
	}
	@media (max-width: 599px) {
		.gantt {
			--gantt-name-col: 7.75rem;
			--gantt-divider-w: 0px;
		}
	}
	/* The toolbar's task pill floats over the foot of the chart under 1300 px (GanttToolbar.svelte:
	   a phone, a tablet, Split, and a desktop with the details docked): the scroller keeps its
	   height and its gap as room, while it shows, so that the last row can be scrolled up out from
	   under it. (Invalid without a pill: no room is kept.) */
	@container gantt (max-width: 1299px) {
		.scroller {
			--gantt-pill-reserve: calc(var(--gantt-pill-h) + 2 * var(--space-2));
			padding-block-end: var(--gantt-pill-reserve, 0px);
		}
	}
</style>
