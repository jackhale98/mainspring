<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Gantt's one row of tools (ADR-0009, ADR-0025 #6): on a desktop and a tablet a slim band above
	the chart with what adds or changes on the left (Add task, Assign, Filter), what changes the
	picture on the right (the critical path, the zoom, Today, "…"), and between them the selected (or
	hovered) task and the legend of the today and status-date lines. On a phone the chips are one
	compact row above the chart and the task line floats (it also floats in a chart under 1300 px, and
	the legend yields under 1150 px: polish 20). Only DOM and tokens: it holds no state; the Gantt owns the zoom. The chips are a plain group: each is a normal tab
	stop (a toolbar role would promise arrow-key navigation that three chips do not need). The
	critical-path chip is not `disabled` while the analysis does not exist (a disabled control
	drops out of the tab order and hides its reason): it is `aria-disabled`, stays reachable and
	says why in text a screen reader reads, and it is ruby when on (the critical path's colour). The selected task's line is a polite live region
	with the people on it; the hovered one is shown but not announced. The task line is a pill that
	floats over the chart and exists only while there is a task, so it never moves the chart.
	The "…" chip (RowMenu.svelte) is the one overflow menu: the selected task's row actions and, with
	no selection needed, the exports of the chart (phase-4.md 18.20); no export chip is added to the row.
	The Filter pill (FilterControl.svelte: by person and by flag, phase-3.md "Amendments from T19") is
	the chip after the people picker, for every pointer; on a phone it is what makes the
	critical-path chip an icon up to 599 px, so that six 44 px controls fit the row.
	Over 400 lines on purpose: about two thirds are the styles of the chips, pills and the phone
	layout; the script is small.
	Critical path and float are estimates (phase-2.md 6.2.1): the chip describes itself so, a
	task's estimate note sits apart at the end of its line and stays visible when the line is cut
	(a phone), and with nothing selected the pill says when the whole path is before the status
	date, so an empty highlight is never unexplained.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { ZOOM_ORDER, ZOOM_PRESETS, nearestLevel, type ZoomLevel } from '../../lib/gantt/scale';
	import type { RowLine } from '../../lib/gantt/describe';
	import type { LineState } from '../../lib/gantt/model';
	import type { CriticalChip } from '../../lib/gantt/analysis';
	import { strings } from '../../lib/strings';
	import Icon from '../Icon.svelte';
	import Select from '../ui/Select.svelte';
	import type { AddMode } from '../../lib/gantt/add-task';
	import AddTaskMenu from './AddTaskMenu.svelte';
	import FilterControl from './FilterControl.svelte';
	import PeoplePicker from './PeoplePicker.svelte';
	import RowMenu from './RowMenu.svelte';
	import type { ExportEntries, RowAction } from './types';

	interface Props {
		/** A phone's row: its own order, as it was, and the task line floats under the chart's foot. */
		phone?: boolean;
		pxPerDay: number;
		selected: RowLine;
		hover: RowLine;
		/** Whether Today has a line on the chart to go to. */
		hasMarker: boolean;
		lines: { today: LineState; status: LineState; merged: boolean };
		dimmed: boolean;
		/** The critical-path toggle: available once the analysis exists. */
		critical: CriticalChip;
		onlevel: (level: ZoomLevel) => void;
		ontoday: () => void;
		oncritical: () => void;
		/** The people picker's props (R6; polish 17): given for a mouse when the plan has people. */
		people?: ComponentProps<typeof PeoplePicker> | undefined;
		/** The filter by person and flag (phase-3.md "Amendments from T19"): on every layout, for every pointer. */
		filter?: ComponentProps<typeof FilterControl> | undefined;
		/** The Add task (+) control (ADR-0013): first, on every layout. */
		add?:
			| {
					hasSelection: boolean;
					canSubtask: boolean;
					onadd: (mode: AddMode) => Promise<unknown> | void;
			  }
			| undefined;
		/** The selected task's row actions (R5), as buttons. */
		rowActions?:
			| { actions: readonly RowAction[]; disabled: boolean; onaction: (id: string) => void }
			| undefined;
		/** The chart's exports, in the same "More actions" menu (phase-4.md 18.20). */
		exports?: ExportEntries | undefined;
		/** The menu's way to the baseline. */
		onbaseline?: (() => void) | undefined;
		/**
		 * The height of the task pill while it shows, else 0: on a phone it floats over the foot of
		 * the chart, which reserves that much room at the bottom of the scroller.
		 */
		onpill?: (height: number) => void;
	}
	let {
		phone = false,
		pxPerDay,
		selected,
		hover,
		hasMarker,
		lines,
		dimmed,
		critical,
		onlevel,
		ontoday,
		oncritical,
		people,
		filter,
		add,
		rowActions,
		exports,
		onbaseline,
		onpill,
	}: Props = $props();

	const L = strings.gantt.lines;
	const label = (text: string, state: LineState): string => (state === 'off' ? L.off(text) : text);
	const level = $derived(nearestLevel(pxPerDay));
	/** Whether the zoom is exactly a preset; between two (after a pinch) the select says "custom". */
	const zoomExact = $derived(ZOOM_ORDER.some((z) => ZOOM_PRESETS[z] === pxPerDay));
	/** The pill's line: the selected task, else the note on an empty highlight (note only). */
	const line = $derived(
		selected.text === '' && critical.note !== null ? { text: '', note: critical.note } : selected,
	);
	const empty = (l: RowLine): boolean => l.text === '' && l.note === null;

	let taskH = $state(0);
	let hoverH = $state(0);
	// The pill that shows: the hovered one over the selected one, none for an empty line.
	const pillH = $derived(!empty(hover) ? hoverH : empty(line) ? 0 : taskH);
	$effect(() => onpill?.(pillH));
</script>

<div class="bar" class:assigning={people?.assigning != null} class:lined={!empty(line)}>
	<div class="chips" role="group" aria-label={strings.gantt.toolbar} data-toolbar="gantt">
		{#if add}<AddTaskMenu {...add} />{/if}
		{#if phone}
			{@render zoom()}
			{@render todayChip()}
			{@render criticalChip()}
			{@render picker()}
		{:else}
			{@render picker()}
			<div class="mid">{@render taskLine()}{@render legend()}</div>
			{@render criticalChip()}
			{@render zoom()}
			{@render todayChip()}
		{/if}
		{#if rowActions}
			<RowMenu {...rowActions} {exports} {onbaseline} />
		{/if}
	</div>
	{#if phone}{@render taskLine()}{/if}
</div>

{#snippet picker()}
	{#if people && people.people.length > 0}<PeoplePicker {...people} />{/if}
	{#if filter}<FilterControl {...filter} />{/if}
{/snippet}

{#snippet zoom()}
	<label class="chip select" data-narrow="shrink">
		<span class="sr-only">{strings.gantt.zoom}</span>
		<!-- Between two presets the select shows "Week (custom)", so that choosing Week still changes it. -->
		<Select
			variant="inline"
			value={zoomExact ? level : 'custom'}
			onchange={(v) => {
				if (v !== 'custom') onlevel(v as ZoomLevel);
			}}
			aria-label={strings.gantt.zoom}
		>
			{#if !zoomExact}
				<option value="custom" disabled
					>{strings.gantt.levelCustom(strings.gantt.level[level])}</option
				>
			{/if}
			{#each ZOOM_ORDER as z (z)}
				<option value={z}>{strings.gantt.level[z]}</option>
			{/each}
		</Select>
	</label>
{/snippet}

{#snippet todayChip()}
	<button
		type="button"
		class="chip today"
		data-narrow="icon-phone"
		onclick={ontoday}
		disabled={!hasMarker}
		aria-label={hasMarker ? strings.gantt.today : strings.gantt.todayOff}
		title={hasMarker ? strings.gantt.today : strings.gantt.todayOff}
	>
		<Icon name="today" size={14} /><span class="lbl">{strings.gantt.today}</span>
	</button>
{/snippet}

{#snippet criticalChip()}
	<button
		type="button"
		class="chip critical"
		data-narrow="icon-phone"
		aria-label={strings.gantt.criticalPath}
		aria-pressed={critical.available ? critical.pressed : undefined}
		aria-disabled={critical.available ? undefined : 'true'}
		aria-describedby="critical-why"
		title={critical.why}
		onclick={() => {
			if (critical.available) oncritical();
		}}
	>
		<Icon name="route" size={14} /><span class="lbl">{strings.gantt.criticalPath}</span>
	</button>
	<span id="critical-why" class="sr-only">{critical.why}</span>
{/snippet}

{#snippet taskLine()}
	<!-- The task line is a live region that always exists; its pill shows only with text. -->
	<p
		class="task"
		role="status"
		bind:clientHeight={taskH}
		class:sr-only={empty(line) || !empty(hover)}
		class:wrap={line.text === ''}
	>
		{@render parts(line)}
	</p>
	{#if !empty(hover)}<p class="task hover" aria-hidden="true" bind:clientHeight={hoverH}>
			{@render parts(hover)}
		</p>{/if}
{/snippet}

{#snippet legend()}
	<ul class="legend" aria-label={strings.gantt.legend}>
		{#if lines.merged}
			<li class:off={lines.today === 'off'}>
				<i class="line today"></i>{label(L.both, lines.today)}
			</li>
		{:else}
			{#if lines.today}
				<li class:off={lines.today === 'off'}>
					<i class="line today"></i>{label(L.today, lines.today)}
				</li>
			{/if}
			{#if lines.status}
				<li class:off={lines.status === 'off'}>
					<i class="line status"></i>{label(L.status, lines.status)}
				</li>
			{/if}
		{/if}
		{#if dimmed}<li class="stale">{strings.gantt.lastGood}</li>{/if}
	</ul>
{/snippet}

{#snippet parts(l: RowLine)}
	{#if l.text !== ''}<span class="text">{l.text}</span>{/if}{#if l.note}<span class="note"
			>{#if l.text !== ''}<span class="sr-only">{'. '}</span>{/if}{l.note}</span
		>{/if}
{/snippet}

<style>
	/* A slim band above the chart (not over it): chips, then the selected task, then the legend.
	   A phone has no band: its chips are the row, its task line floats (below). */
	.bar {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-inline-size: 0;
		/* One height with and without the legend: opening the details must not move the rows. */
		min-block-size: 49px;
		box-sizing: border-box;
		padding: 7px 14px;
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface);
	}
	/* Centred: the row is as tall as its tallest control, and a chip in a
	   wrapper (a menu, the people picker, the filter) must sit on the same line as a bare one. */
	.chips {
		flex: 1 1 auto;
		min-inline-size: 0;
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	/* Between what adds and changes (left) and what changes the picture (right): the selected task's
	   line and the legend, or the room they would take. */
	.mid {
		flex: 1 1 0;
		min-inline-size: 0;
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}
	.chip {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		block-size: var(--gantt-chip-height);
		padding-inline: 12px;
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: 999px;
		background: var(--color-gantt-chip);
		box-shadow: var(--gantt-chip-shadow);
		color: var(--color-gantt-text);
		font: inherit;
		font-size: var(--text-xs);
		font-weight: 500;
		white-space: nowrap;
		backdrop-filter: blur(6px);
		cursor: pointer;
	}
	.chip:hover:not(:disabled) {
		background: var(--color-gantt-inset);
	}
	.chip:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.chip:focus-visible,
	.chip:has(:global(select:focus-visible)) {
		outline: 2px solid var(--color-gantt-accent);
		outline-offset: 2px;
	}
	.select {
		padding-inline-end: 26px;
	}
	/* The critical path is ruby: a ruby wash and ink when on, and a ruby icon either way. */
	.critical :global(.icon) {
		color: var(--color-critical);
	}
	.critical[aria-pressed='true'] {
		border-color: var(--color-gantt-crit-border);
		background: var(--color-gantt-crit-wash);
		color: var(--color-gantt-crit-ink);
		font-weight: 600;
	}
	/* Not available yet: dimmed, but still readable and reachable (aria-disabled, not disabled). */
	.critical[aria-disabled='true'] {
		cursor: default;
		opacity: 0.7;
	}
	.task {
		flex: 1 1 0;
		min-inline-size: 0;
		box-sizing: border-box;
		display: flex;
		gap: 0.6em;
		margin: 0;
		padding: 6px 14px;
		overflow: hidden;
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: 999px;
		background: var(--color-gantt-chip);
		color: var(--color-gantt-text);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
		text-overflow: ellipsis;
		white-space: nowrap;
		pointer-events: none;
	}
	/* The line is cut, never the estimate note after it (a phone has room for little else). */
	.task .text {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.task .note {
		flex: none;
		font-weight: 600;
	}
	/* A note alone (nothing selected) wraps rather than being cut. */
	.task.wrap {
		border-radius: 14px;
		white-space: normal;
		/* Not squeezed to a column beside the chips; its text is two lines at most (the whole of it
		   stays in this status node for a screen reader). */
		min-inline-size: min(14rem, 40%);
	}
	.task.wrap .note {
		flex: 1 1 auto;
		min-inline-size: 0;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
	}
	/* The band keeps the height of a two-line note while there is one, even when assign mode puts
	   the note away, so that the chart below does not jump. */
	@container gantt (min-width: 1300px) {
		.bar:has(.task.wrap:not(.sr-only)) {
			min-block-size: 68px;
		}
	}
	.legend {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
		margin: 0 0 0 auto;
		padding: 6px 12px;
		list-style: none;
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: 999px;
		background: var(--color-gantt-chip);
		color: var(--color-gantt-text-muted);
		font-size: var(--text-xs);
		pointer-events: none;
	}
	.legend:not(:has(li)) {
		display: none;
	}
	.legend li {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	.legend li.off {
		font-style: italic;
	}
	.legend li.off .line {
		opacity: 0.4;
	}
	.line {
		display: inline-block;
		inline-size: var(--gantt-marker-width);
		block-size: 0.9rem;
	}
	.line.today {
		background: var(--color-today);
	}
	.line.status {
		background: repeating-linear-gradient(
			to bottom,
			var(--color-status-date) 0 calc(var(--gantt-dash) * 1.5),
			transparent calc(var(--gantt-dash) * 1.5) calc(var(--gantt-dash) * 2.5)
		);
	}
	/* 4.5:1 at least on the glass chip, light and dark (tests/ci/palette.test.ts). */
	.stale {
		color: var(--color-pending);
		font-weight: 600;
	}
	/* The palette's pieces (the Assign button, the recent chips) answer to the same widths in
	   `PeoplePicker.svelte`. A finger books people in the details sheet: no picker there. */
	@media (pointer: coarse) {
		.chip {
			min-block-size: var(--size-tap);
		}
		/* A finger's select is 16 px (Base.astro: iOS zooms into a smaller field), which makes the zoom
		   pill wider; it takes the difference out of its own padding so that the row still fits 360 px. */
		.select {
			padding-inline: 10px 22px;
			--select-caret-end: 8px;
		}
	}
	/* A chart under 1300 px (Split beside the editor, a tablet, a desktop with the details docked:
	   1440 px wide is 964 px of chart) has no room in the band for the selected task's line beside
	   the chips (polish 20: the line was squeezed to an "F"): it floats over the foot of the chart, as on a phone, so it is never cut to a letter
	   and nothing in the band moves. The Gantt keeps the last row clear of it (Gantt.svelte). */
	@container gantt (max-width: 1299px) {
		.task {
			position: absolute;
			z-index: 6;
			inset-inline-start: var(--space-2);
			inset-block-end: var(--space-2);
			max-inline-size: calc(100% - 2 * var(--space-2));
			box-shadow: var(--gantt-chip-shadow);
			backdrop-filter: blur(6px);
		}
		.task.hover {
			z-index: 7;
		}
	}
	/* A narrow chart has the room of its chips and no more: the band's side padding is the
	   little that can go (the filter pill is one more chip). */
	@container gantt (max-width: 899px) {
		.bar {
			padding-inline: var(--space-2);
		}
		.chips {
			gap: 6px;
		}
	}
	/* The note that stands alone (nothing selected) wraps, so it cannot be squeezed to a column
	   beside the pill: it waits until assign mode ends. */
	.bar.assigning .task.wrap {
		display: none;
	}
	/* The selected task's line (or a note that stands alone, which needs its two lines) needs its
	   room more than the legend does, in a chart of 1300 to 1599 px (under it the line floats): the
	   chips, the line and the legend together are more than the band, and a legend that shrank
	   beside the line would be cut ("Status da…") or wrap into a column instead. It follows the
	   selection, not the hover, so the legend does not flicker as the pointer crosses bars (review). */
	@container gantt (min-width: 1300px) and (max-width: 1599px) {
		.bar.lined .legend li:not(.stale) {
			display: none;
		}
		.bar.lined .legend:not(:has(.stale)) {
			display: none;
		}
		/* With nothing selected the legend stays, so a hovered task's pill has no room in the band:
		   it floats over the chart's foot, as under 1300 px, and nothing in the band moves. */
		.bar:not(.lined) .task.hover {
			position: absolute;
			z-index: 7;
			inset-inline-start: var(--space-2);
			inset-block-end: var(--space-2);
			max-inline-size: calc(100% - 2 * var(--space-2));
			box-shadow: var(--gantt-chip-shadow);
			backdrop-filter: blur(6px);
		}
	}
	/* Assign mode needs the room for its pill: the legend gives way to it (and to the task line). */
	.bar.assigning .legend li:not(.stale) {
		display: none;
	}
	.bar.assigning .legend:not(:has(.stale)) {
		display: none;
	}
	/* A very narrow chart (Split on a small window): while assigning, the pill that names the
	   person needs the room, so Today and Critical path are their icons (their aria-labels are
	   their names) until it ends. */
	@container gantt (max-width: 699px) {
		.bar.assigning .today .lbl,
		.bar.assigning .critical .lbl {
			display: none;
		}
		.bar.assigning .today,
		.bar.assigning .critical {
			padding-inline: 9px;
		}
	}
	/* A narrow chart (Split, or a desktop with the details docked) has no room for the legend lines:
	   the chips are about 820 px and the legend about 240 px beside them, which is 1095 px with the
	   band's padding, so under 1150 px it is cut. Only the "last good schedule" notice stays, since that one is a state the user must see. */
	@container gantt (max-width: 1149px) {
		.legend li:not(.stale) {
			display: none;
		}
		.legend:not(:has(.stale)) {
			display: none;
		}
	}
	/* The "last good schedule" notice beside the legend lines is another 150 px: the lines give way
	   to it under 1300 px. */
	@container gantt (max-width: 1299px) {
		.legend:has(.stale) li:not(.stale) {
			display: none;
		}
	}
	/* A phone: the chips are one compact row above the chart; nothing floats over it but the
	   task line, which has no room to spare and shows only with a task. */
	@media (max-width: 599px) {
		/* Zoom, Today, Add task, the critical path, the filter and the row menu fit 44 px apiece
		   without a clip (the critical path is its icon: data-narrow="icon-phone"). */
	}
	@media (max-width: 599px) {
		.bar {
			display: contents;
		}
		.chips {
			/* The chart's column holds it here: it may not take the chart's height. */
			flex: none;
			padding: var(--space-2) var(--space-2);
			background: var(--color-gantt-surface);
			border-block-end: 1px solid var(--color-gantt-border);
			flex-wrap: nowrap;
		}
		.legend {
			display: none;
		}
		/* On a phone Today is its icon alone (data-narrow="icon-phone": src/styles/toolbar.css) and the
		   zoom select shrinks (data-narrow="shrink"): nothing wraps or is cut off at 360 px. */
		.task {
			position: absolute;
			z-index: 6;
			inset-inline-start: var(--space-2);
			max-inline-size: calc(100% - 2 * var(--space-2));
			box-shadow: var(--gantt-chip-shadow);
			backdrop-filter: blur(6px);
		}
		.task:not(.sr-only) {
			inset-block-end: var(--space-2);
		}
		.task.hover {
			z-index: 7;
		}
	}
	/* Under 400 px, after the phone rules above: the six controls need the gaps tightened and the
	   band's side padding, but the "+" keeps clear of the panel's rounded edge (10 px; it was 4, on a
	   real iPhone 2026-12-17). At 360 px only 6 px is left over. (The zoom chip's own padding is the
	   `shrink` form's rule: src/styles/toolbar.css.) */
	@media (max-width: 399px) {
		.chips {
			gap: var(--space-1);
			padding-inline: 10px;
		}
	}
	@media (max-width: 369px) {
		.chips {
			padding-inline: 6px;
		}
	}
</style>
