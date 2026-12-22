<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The groups of the Work view (phase-5.md section 6). My work is one list whose headings stay at the
	top, carry their counts and shut (Done and Later start shut). The board (`columns`) has its three columns
	side by side at every width, each scrolling by itself. Where they do not fit (`swipe`: a phone, a
	narrow panel) a column takes most of the width, the next one shows at the edge, and a swipe goes from one to
	the next. With a mouse a card is dragged from one to another. The columns take only what a move can
	write: a milestone is not In progress.
-->
<script lang="ts">
	import { workStrings as S } from '../../lib/strings-work';
	import type { TaskId } from '../../lib/tjp/index';
	import { percentFor } from '../../lib/work/items';
	import type { BoardColumn } from '../../lib/work/types';
	import Icon from '../Icon.svelte';
	import WorkRow from './WorkRow.svelte';
	import type { WorkGroup, WorkState } from './work-state.svelte';

	interface Props {
		w: WorkState;
		columns: boolean;
		swipe: boolean;
		/** Cards can be dragged (not with a finger: that scrolls). */
		drag: boolean;
		readOnly: boolean;
		ondetails: (() => void) | undefined;
	}
	let { w, columns, swipe, drag, readOnly, ondetails }: Props = $props();
	const uid = $props.id();

	/** The row that has the focus, or had it last: its list's tab stop. */
	let focused = $state<TaskId | null>(null);
	const stopOf = (g: WorkGroup): TaskId | undefined =>
		(g.items.find((i) => i.task === focused) ?? g.items[0])?.task;
	let over = $state<string | null>(null);
	const takes = (id: string): boolean =>
		w.dragging !== null && percentFor(id as BoardColumn, w.dragging) !== null;
</script>

<div
	class="groups"
	class:columns
	class:swipe
	data-scroller={columns ? undefined : ''}
	data-work-list
>
	{#each w.groups as g (g.id)}
		{@const shut = !columns && w.isShut(g.id)}
		<section
			aria-labelledby="{uid}-{g.id}"
			data-group={g.id}
			class:over={over === g.id && takes(g.id)}
			ondragover={(e) => {
				if (!columns || !takes(g.id)) return;
				e.preventDefault();
				over = g.id;
			}}
			ondragleave={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node | null)) over = null;
			}}
			ondrop={(e) => {
				if (!w.dragging || !takes(g.id)) return;
				e.preventDefault();
				over = null;
				void w.move(w.dragging, g.id as BoardColumn);
			}}
		>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (takes the focus when its last card has left) -->
			<h2 class:late={g.late && g.items.length > 0} tabindex={columns ? -1 : undefined}>
				{#if columns}
					<span class="title" id="{uid}-{g.id}">{g.label}</span>
					<span class="count">{g.items.length}</span>
				{:else}
					<button
						type="button"
						data-toggle={g.id}
						aria-expanded={!shut}
						aria-controls="{uid}-{g.id}-list"
						onclick={() => w.toggle(g.id)}
					>
						<span class="twisty" class:shut><Icon name="chevronDown" size={16} /></span>
						<span class="title" id="{uid}-{g.id}">{g.label}</span>
						<span class="count">{g.items.length}</span>
						{#if g.hint}<span class="hint">{g.hint}</span>{/if}
					</button>
				{/if}
			</h2>
			<div
				id="{uid}-{g.id}-list"
				class="list"
				hidden={shut}
				data-scroller={columns ? '' : undefined}
			>
				{#if shut}{:else if g.items.length === 0}
					<p class="none">{S.none}</p>
				{:else}
					<ul>
						{#each g.items as item (item.task)}
							<WorkRow
								{w}
								{item}
								card={columns}
								{drag}
								{readOnly}
								stop={stopOf(g) === item.task}
								onfocus={() => (focused = item.task)}
								{ondetails}
							/>
						{/each}
					</ul>
				{/if}
			</div>
		</section>
	{/each}
</div>

<style>
	.groups {
		flex: 1 1 0;
		min-block-size: 0;
		overflow-y: auto;
		/* An open details sheet covers the list's end: room to scroll the last row above it. */
		padding-block-end: var(--tree-inset, 0);
	}
	h2 {
		position: sticky;
		inset-block-start: 0;
		z-index: 1;
		margin: 0;
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	h2 button {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		inline-size: 100%;
		min-block-size: var(--size-tap);
		padding: 0 var(--space-4);
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	h2 button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
	}
	.twisty {
		display: inline-grid;
		transition: transform var(--motion-fast);
	}
	.twisty.shut {
		transform: rotate(-90deg);
	}
	.count {
		color: var(--color-text-muted);
		font-weight: 500;
		font-variant-numeric: tabular-nums;
	}
	.late,
	.late .count {
		color: var(--color-ruby-ink);
	}
	.hint {
		margin-inline-start: auto;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 400;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.none {
		margin: 0;
		padding: var(--space-3) var(--space-4);
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	/* The board. */
	.columns {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--space-4);
		padding: var(--space-4);
		overflow: hidden;
	}
	.columns section {
		display: flex;
		flex-direction: column;
		min-block-size: 0;
		border-radius: var(--radius-lg, 14px);
		background: var(--color-surface-sunken);
	}
	.columns section.over {
		outline: 2px solid var(--color-accent);
		outline-offset: -2px;
	}
	.columns h2 {
		position: static;
		display: flex;
		justify-content: space-between;
		padding: var(--space-3) var(--space-4) var(--space-2);
		border: 0;
		background: none;
	}
	.columns .list {
		flex: 1 1 0;
		min-block-size: 0;
		overflow-y: auto;
		padding: var(--space-1) var(--space-3) max(var(--space-3), var(--tree-inset, 0px));
	}
	.columns ul {
		display: grid;
		gap: var(--space-3);
	}
	.columns .none {
		padding-inline: var(--space-1);
	}
	.columns h2:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
		border-radius: var(--radius-lg, 14px);
	}
	/* No room for three: one at a time, with the edge of the next, and a swipe between them. */
	.columns.swipe {
		display: flex;
		gap: var(--space-3);
		padding: var(--space-3);
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scroll-padding-inline: var(--space-3);
		scroll-snap-type: x mandatory;
		scrollbar-width: none;
	}
	.swipe section {
		flex: 0 0 min(82%, 22rem);
		scroll-snap-align: center;
	}
	.swipe section:first-child {
		scroll-snap-align: start;
	}
	.swipe section:last-child {
		scroll-snap-align: end;
	}
</style>
