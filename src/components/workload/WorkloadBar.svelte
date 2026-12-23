<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Workload toolbar (phase-3.md 9.2, 9.3): the zoom (Day, Week, Month), the unit (Hours or %),
	the thresholds, Today, and the legend of the bands. On a desktop and a tablet these chips sit
	in the view's one row of tools; on a phone they are one compact row above the
	heatmap (the zoom is a menu, the thresholds an icon that opens a sheet, Today an icon). Between
	them and the legend is the cell line: the hovered cell (not announced) or the selected one (a
	polite live region), in the words of its accessible name; on a phone it floats at the foot of
	the heatmap, as the Gantt's task line does.

	The Resources lanes (T15) use the same bar with `variant="lanes"`: the zoom, Today and the line,
	without the unit and the thresholds (the lanes draw no numbers, and the thresholds are the
	heatmap's: one rule for "over"), and their own legend (LanesLegend.svelte).

	On a desktop and a tablet the row reads as every view's does (ADR-0025 #6): what adds or changes
	on the left (the People view's own buttons come first in the bar), what changes the picture on the
	right. The heatmap adds nothing, so its legend stands on the left where the bar is wide enough.

	The legend says what each band looks like, with its cue besides colour (over is hatched and has
	a corner mark), and shows the today and status-date lines when they are on the chart, as the
	Gantt's does. Where the bar has no room for it, a Legend button opens it (LegendPopover.svelte).
	It holds no state: the heatmap owns the choices.
-->
<script lang="ts">
	import type { EngineLeaveType } from '../../engine/protocol';
	import type { HeatUnit } from '../../lib/workload/heat-prefs';
	import { lanesStrings as L } from '../../lib/strings-lanes';
	import { workloadStrings as W } from '../../lib/strings-workload';
	import type { BucketKind, Thresholds } from '../../lib/workload/types';
	import Icon from '../Icon.svelte';
	import Select from '../ui/Select.svelte';
	import SegmentTabs from '../people/SegmentTabs.svelte';
	import LanesLegend from '../resources/LanesLegend.svelte';
	import BandLegend from './BandLegend.svelte';
	import LegendPopover from './LegendPopover.svelte';
	import ThresholdsPopover from './ThresholdsPopover.svelte';

	type Line = 'on' | 'off' | null;
	interface Props {
		/** The heatmap's bar (unit, thresholds and the bands' legend) or the lanes' (zoom and Today). */
		variant?: 'heat' | 'lanes';
		/** The leave types the lanes' legend shows. */
		leaveTypes?: readonly EngineLeaveType[];
		/** The lanes: the plan records work, so the legend has its mark. */
		recorded?: boolean;
		zoom: BucketKind;
		unit?: HeatUnit;
		thresholds?: Thresholds;
		onzoom: (z: BucketKind) => void;
		onunit?: (u: HeatUnit) => void;
		onthresholds?: (t: Thresholds) => boolean;
		ontoday: () => void;
		/** Whether Today has a column to go to. */
		hasToday: boolean;
		dimmed: boolean;
		/** The hovered cell's sentence (shown, not announced). */
		hover: string;
		/** The selected cell's sentence (announced). */
		selected: string;
		lines: { today: Line; status: Line; merged: boolean };
		/** Which copy this is: ids differ between the toolbar's two places. */
		scope: string;
	}
	let {
		variant = 'heat',
		leaveTypes = [],
		recorded = false,
		zoom,
		unit = 'hours',
		thresholds = { spareBelow: 80, overAbove: 100 },
		onzoom,
		onunit = () => undefined,
		onthresholds = () => false,
		ontoday,
		hasToday,
		dimmed,
		hover,
		selected,
		lines,
		scope,
	}: Props = $props();

	const ZOOMS = [
		{ id: 'day' as const, label: W.level.day },
		{ id: 'week' as const, label: W.level.week },
		{ id: 'month' as const, label: W.level.month },
	];
	const heat = $derived(variant === 'heat');
	/** Test ids and element ids differ between the two views, which can both be mounted. */
	const id = $derived(heat ? 'heat' : 'lanes');
	const UNITS = [
		{ id: 'hours' as const, label: W.unitHours },
		{ id: 'percent' as const, label: W.unitPercent },
	];
</script>

<div
	class="chips"
	data-toolbar="workload"
	role="group"
	aria-label={heat ? W.toolbar : L.toolbar}
	data-testid="{id}-toolbar"
>
	<span class="zoom-radios" data-narrow="own">
		<SegmentTabs
			items={ZOOMS}
			value={zoom}
			onchange={onzoom}
			label={W.zoom}
			prefix="{id}-zoom-{scope}"
			kind="radios"
		/>
	</span>
	<label class="chip select zoom-select" data-narrow="fixed">
		<span class="sr-only">{W.zoom}</span>
		<Select
			variant="inline"
			value={zoom}
			aria-label={W.zoom}
			options={ZOOMS.map((z) => ({ value: z.id, label: z.label }))}
			onchange={(v) => onzoom(v as BucketKind)}
		/>
	</label>
	{#if heat}
		<span class="unit-radios" data-narrow="own">
			<SegmentTabs
				items={UNITS}
				value={unit}
				onchange={onunit}
				label={W.unit}
				prefix="heat-unit-{scope}"
				kind="radios"
			/>
		</span>
		<!-- A phone: one button that switches the unit (two pills do not fit 360 px beside the rest). -->
		<button
			type="button"
			class="chip unit-toggle"
			data-narrow="fixed"
			data-testid="heat-unit-toggle"
			aria-label="{unit === 'hours' ? W.unitHours : W.unitPercent}: {unit === 'hours'
				? W.unitHint.percent
				: W.unitHint.hours}"
			onclick={() => onunit(unit === 'hours' ? 'percent' : 'hours')}
		>
			{unit === 'hours' ? W.unitHours : W.unitPercent}
		</button>
		<ThresholdsPopover {thresholds} onchange={onthresholds} />
	{/if}
	<button
		type="button"
		class="chip today"
		data-narrow="icon"
		onclick={ontoday}
		disabled={!hasToday}
		aria-label={hasToday ? W.today : W.todayOff}
	>
		<Icon name="today" size={14} /><span class="lbl">{W.today}</span>
	</button>
	<span class="legend-button {variant}"><LegendPopover {id}>{@render legend()}</LegendPopover></span
	>
</div>

<!-- The selected cell's line is a live region that always exists; its pill shows only with text. -->
<p
	class="line"
	class:sr-only={selected === '' || hover !== ''}
	role="status"
	data-testid="{id}-line"
>
	{selected}
</p>
{#if hover !== ''}<p class="line hover" aria-hidden="true">{hover}</p>{/if}

<div class="legend {variant}">{@render legend()}</div>
{#if dimmed}<p class="stale" title={W.lastGood}>{W.lastGood}</p>{/if}

{#snippet legend()}
	{#if heat}<BandLegend />{:else}<LanesLegend types={leaveTypes} {recorded} />{/if}
	<ul class="lines" aria-label={W.legendLines}>
		{#if lines.merged}
			<li class:off={lines.today === 'off'}><i class="ln today"></i>{W.legendBoth}</li>
		{:else}
			{#if lines.today}<li class:off={lines.today === 'off'}>
					<i class="ln today"></i>{W.legendToday}
				</li>{/if}
			{#if lines.status}<li class:off={lines.status === 'off'}>
					<i class="ln status"></i>{W.legendStatus}
				</li>{/if}
		{/if}
	</ul>
{/snippet}

<style>
	.chips {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-2);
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
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.select {
		padding-inline-end: 26px;
	}
	.zoom-select,
	.unit-toggle {
		display: none;
	}
	.line {
		flex: 1 1 0;
		min-inline-size: 0;
		box-sizing: border-box;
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
	.line:empty {
		display: none;
	}
	/* The legend: the bands, the leave stripes and the lines, in one pill. It needs a wide bar (below);
	   the thresholds panel has the bands with their rules at any width. */
	.legend {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		color: var(--color-gantt-text-muted);
		font-size: var(--text-xs);
	}
	/* What changes the picture is on the right; the heatmap's legend is on the left. */
	.chips {
		order: 3;
		margin-inline-start: auto;
	}
	.line {
		order: 1;
	}
	.legend.heat {
		order: 0;
	}
	.legend.lanes {
		order: 2;
	}
	.lines {
		display: flex;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.lines li {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		white-space: nowrap;
	}
	.lines li.off {
		font-style: italic;
	}
	.lines:not(:has(li)) {
		display: none;
	}
	.stale {
		order: 2;
		/* The controls keep their room: this is cut first, and the cells are dimmed as well. */
		flex: 0 1 auto;
		min-inline-size: 0;
		margin: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-xs);
		color: var(--color-pending);
		font-weight: 600;
	}
	.ln {
		display: inline-block;
		inline-size: var(--gantt-marker-width);
		block-size: 0.9rem;
	}
	.ln.today {
		background: var(--color-today);
	}
	.ln.status {
		background: repeating-linear-gradient(
			to bottom,
			var(--color-status-date) 0 calc(var(--gantt-dash) * 1.5),
			transparent calc(var(--gantt-dash) * 1.5) calc(var(--gantt-dash) * 2.5)
		);
	}
	.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	@media (pointer: coarse) {
		.chip {
			min-block-size: var(--size-tap);
		}
	}
	/* The legend needs a wide bar: beside the lanes' buttons and period line about 2100 px, and for
	   the heatmap, which has the left to itself, 1200 px. Under that the button opens it. */
	.legend-button {
		display: none;
	}
	@container (max-width: 2099px) {
		.legend.lanes {
			display: none;
		}
		.legend-button.lanes {
			display: inline-flex;
		}
	}
	@container (max-width: 1199px) {
		.legend.heat {
			display: none;
		}
		.legend-button.heat {
			display: inline-flex;
		}
	}
	/* Beside the details at 1024 px, or in a Split: the pairs of buttons as on a phone, so that nothing is
	   pushed past the edge and the period's line stays readable. */
	@container (max-width: 699px) {
		.zoom-radios,
		.unit-radios {
			display: none;
		}
		.unit-toggle {
			display: inline-flex;
			justify-content: center;
			min-inline-size: var(--size-tap);
		}
		.zoom-select {
			display: inline-flex;
		}
	}
	/* A phone: one compact row; the line floats at the foot of the heatmap (Workload.svelte). */
	@media (max-width: 599px) {
		/* Clear of the panel's edge and the rule above (a real iPhone, 2026-12-17). */
		.chips {
			padding: var(--space-2) var(--space-3);
		}
		.zoom-radios,
		.unit-radios {
			display: none;
		}
		.unit-toggle {
			display: inline-flex;
			justify-content: center;
			min-inline-size: var(--size-tap);
		}
		.zoom-select {
			display: inline-flex;
		}
		.legend,
		.stale {
			display: none;
		}
		.chips {
			margin-inline-start: 0;
		}
		.line {
			position: absolute;
			z-index: 6;
			inset-inline-start: var(--space-2);
			inset-block-end: var(--space-2);
			max-inline-size: calc(100% - 2 * var(--space-2));
			flex: none;
			box-shadow: var(--gantt-chip-shadow);
		}
	}
</style>
