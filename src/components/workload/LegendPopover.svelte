<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Legend button of the Workload and People bars (ADR-0025 #6): what the picture's marks mean,
	one press away at every width (the legend beside the buttons needs a very wide bar). The panel holds the
	view's own legend and the lines that are on the chart (WorkloadBar.svelte gives both).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { workloadStrings as W } from '../../lib/strings-workload';
	import Icon from '../Icon.svelte';
	import Popover from '../ui/Popover.svelte';

	interface Props {
		/** Ids and test ids differ between the views, which can both be mounted. */
		id: string;
		children: Snippet;
	}
	let { id, children }: Props = $props();
	let open = $state(false);
</script>

<span class="host">
	<button
		type="button"
		class="chip"
		data-narrow="icon"
		popovertarget="{id}-legend"
		aria-expanded={open}
		aria-controls="{id}-legend"
		aria-haspopup="true"
		aria-label={W.legendTitle}
		title={W.legendTitle}
		data-testid="{id}-legend-chip"
	>
		<Icon name="list" size={14} /><span class="lbl">{W.legendTitle}</span>
	</button>
	<Popover
		id="{id}-legend"
		label={W.legendTitle}
		testid="{id}-legend"
		placement="anchor"
		width="17rem"
		bind:open
	>
		<div class="panel">
			<p class="title">{W.legendTitle}</p>
			{@render children()}
		</div>
	</Popover>
</span>

<style>
	.host {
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
	.chip:hover {
		background: var(--color-gantt-inset);
	}
	.chip:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.panel {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-4);
		color: var(--color-text);
		font-size: var(--text-sm);
	}
	.title {
		margin: 0;
		font-weight: 600;
	}
	/* One mark to a line: the lists are rows in a bar elsewhere. */
	.panel :global(ul) {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	@media (pointer: coarse) {
		.chip {
			min-block-size: var(--size-tap);
		}
	}
	/* A phone's row has no room for it; the names are on the marks there (the period's details). */
	@media (max-width: 599px) {
		.host {
			display: none;
		}
	}
</style>
