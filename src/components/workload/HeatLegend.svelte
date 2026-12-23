<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The heatmap's Legend button and its card (phase-3.md 9.3, 18.3; phase-5.md, release 5c): what a cell's
	colour means, each band beside the threshold that sets it. The two thresholds are number fields with
	steppers, "Spare below" (default 80) and "Over above" (default 100), in percent of available time,
	stored per plan (heat-state.svelte.ts). A value that would make the pair invalid (spare above over, or
	outside 1 to 500) is refused with a sentence and the fields keep what they had. The lines on the chart
	(today, the status date) are the owner's (`children`).
	The chip opens the shared Popover (ui/Popover.svelte: beside the chip on a desktop, a panel at the foot
	on a phone, inside the viewport; Escape and a press outside close it and the focus returns to the chip).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { THRESHOLD_MAX, THRESHOLD_MIN, validThresholds } from '../../lib/workload/heat-prefs';
	import { DEFAULT_THRESHOLDS, type Thresholds } from '../../lib/workload/types';
	import { workloadStrings as W } from '../../lib/strings-workload';
	import BandLegend from './BandLegend.svelte';
	import Popover from '../ui/Popover.svelte';

	interface Props {
		thresholds: Thresholds;
		/** Returns false when the pair is not valid. */
		onchange: (t: Thresholds) => boolean;
		children: Snippet;
	}
	let { thresholds, onchange, children }: Props = $props();

	let open = $state(false);
	let error = $state(false);
	let spare = $state('');
	let over = $state('');

	$effect(() => {
		spare = String(thresholds.spareBelow);
		over = String(thresholds.overAbove);
	});

	// A stale refusal goes with the card.
	$effect(() => {
		if (!open) error = false;
	});

	function commit(): void {
		const next: Thresholds = { spareBelow: Number(spare), overAbove: Number(over) };
		if (spare.trim() === '' || over.trim() === '' || !validThresholds(next) || !onchange(next)) {
			error = true;
			return;
		}
		error = false;
	}

	/** Steps a field by 5 (the arrows of a number input do 1; Page keys are not wired). */
	function step(which: 'spare' | 'over', by: number): void {
		const cur = Number(which === 'spare' ? spare : over);
		const next = String(
			Math.max(THRESHOLD_MIN, Math.min(THRESHOLD_MAX, (Number.isNaN(cur) ? 0 : cur) + by)),
		);
		if (which === 'spare') spare = next;
		else over = next;
		commit();
	}

	function reset(): void {
		spare = String(DEFAULT_THRESHOLDS.spareBelow);
		over = String(DEFAULT_THRESHOLDS.overAbove);
		commit();
	}
</script>

<span class="host">
	<button
		type="button"
		class="chip"
		data-narrow="fixed"
		popovertarget="heat-legend"
		aria-expanded={open}
		aria-controls="heat-legend"
		aria-haspopup="true"
		data-testid="heat-legend-chip"
	>
		{W.legendTitle}
	</button>
	<Popover
		id="heat-legend"
		label={W.legendTitle}
		testid="heat-legend"
		placement="anchor"
		foot
		width="19rem"
		bind:open
	>
		<div class="panel">
			<BandLegend rules={thresholds} />
			{@render children()}
			<div class="limits">
				{@render field('spare', W.spareBelow, spare)}
				{@render field('over', W.overAbove, over)}
				{#if error}
					<p id="heat-thresholds-error" class="error" role="alert">{W.thresholdsError}</p>
				{/if}
				<button type="button" class="reset" onclick={reset}>{W.thresholdsReset}</button>
			</div>
		</div>
	</Popover>
</span>

{#snippet field(id: 'spare' | 'over', label: string, value: string)}
	<div class="field">
		<label for="heat-{id}">{label}</label>
		<span class="stepper">
			<button type="button" aria-label="{label}: -5" onclick={() => step(id, -5)}>−</button>
			<input
				id="heat-{id}"
				type="number"
				inputmode="numeric"
				min={THRESHOLD_MIN}
				max={THRESHOLD_MAX}
				step="5"
				{value}
				aria-invalid={error}
				aria-describedby={error ? 'heat-thresholds-error' : undefined}
				oninput={(e) => {
					if (id === 'spare') spare = e.currentTarget.value;
					else over = e.currentTarget.value;
				}}
				onchange={commit}
				onkeydown={(e) => {
					if (e.key === 'Enter') commit();
				}}
			/>
			<button type="button" aria-label="{label}: +5" onclick={() => step(id, 5)}>+</button>
			<span class="pct" aria-hidden="true">%</span>
		</span>
	</div>
{/snippet}

<style>
	.host {
		position: relative;
		display: inline-flex;
	}
	.chip {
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
	.chip[aria-expanded='true'] {
		background: var(--color-gantt-inset);
	}
	.chip:focus-visible,
	.reset:focus-visible,
	input:focus-visible,
	.stepper button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
	.limits {
		display: grid;
		gap: var(--space-2);
		padding-block-start: var(--space-3);
		border-block-start: 1px solid var(--color-border);
	}
	.field {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}
	.stepper {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.stepper button {
		display: grid;
		place-items: center;
		inline-size: 28px;
		block-size: 28px;
		padding: 0;
		border: 1px solid var(--color-border-strong);
		border-radius: 50%;
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}
	input {
		inline-size: 3.5rem;
		block-size: 28px;
		box-sizing: border-box;
		padding-inline: 6px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-variant-numeric: tabular-nums;
		text-align: center;
	}
	input[aria-invalid='true'] {
		border-color: var(--color-ruby);
	}
	.pct {
		margin-inline-start: 4px;
		color: var(--color-text-muted);
	}
	.error {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ruby-ink);
	}
	.reset {
		justify-self: start;
		padding: 4px 10px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-xs);
		cursor: pointer;
	}
	@media (pointer: coarse) {
		.chip {
			min-block-size: var(--size-tap);
		}
		.stepper button {
			inline-size: var(--size-tap);
			block-size: var(--size-tap);
		}
		input {
			block-size: var(--size-tap);
		}
		.reset {
			min-block-size: var(--size-tap);
		}
	}
</style>
