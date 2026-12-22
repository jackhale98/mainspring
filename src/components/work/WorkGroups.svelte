<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The groups of the Work view (phase-5.md section 6). My work is one list whose headings stay at the
	top, carry their counts and shut (Done and Later start shut). The board (`columns`) has its three columns
	side by side at every width, each scrolling by itself. Where they do not fit (`swipe`: a phone, a
	narrow panel) a column takes most of the width, the next one shows at the edge, and a swipe goes from one to
	the next. A card is dragged from one to another with
	a mouse, or held for a moment with a finger and then dragged (card-drag.svelte.ts). The columns take only what a move can
	write: a milestone is not In progress.
-->
<script lang="ts">
	import { workStrings as S } from '../../lib/strings-work';
	import type { TaskId } from '../../lib/tjp/index';
	import { percentFor } from '../../lib/work/items';
	import type { BoardColumn, WorkItem } from '../../lib/work/types';
	import Icon from '../Icon.svelte';
	import { CardDrag } from './card-drag.svelte';
	import WorkRow from './WorkRow.svelte';
	import type { WorkGroup, WorkState } from './work-state.svelte';

	interface Props {
		w: WorkState;
		columns: boolean;
		swipe: boolean;
		readOnly: boolean;
		ondetails: (() => void) | undefined;
	}
	let { w, columns, swipe, readOnly, ondetails }: Props = $props();
	const uid = $props.id();

	/** The row that has the focus, or had it last: its list's tab stop. */
	let focused = $state<TaskId | null>(null);
	const stopOf = (g: WorkGroup): TaskId | undefined =>
		(g.items.find((i) => i.task === focused) ?? g.items[0])?.task;

	let el: HTMLDivElement | undefined = $state();
	const drag = new CardDrag<WorkItem>({
		scroller: () => el,
		takes: (item, column) => percentFor(column as BoardColumn, item) !== null,
		drop: (item, column) => void w.move(item, column as BoardColumn),
	});
	$effect(() => (el && columns ? drag.attach(el) : undefined));
</script>

<div
	class="groups"
	class:columns
	class:swipe
	class:dragging={drag.view !== null}
	bind:this={el}
	data-scroller={columns ? undefined : ''}
	data-work-list
>
	{#each w.groups as g (g.id)}
		{@const shut = !columns && w.isShut(g.id)}
		<section aria-labelledby="{uid}-{g.id}" data-group={g.id} class:over={drag.view?.over === g.id}>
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
								held={drag.view?.item.task === item.task}
								onpick={columns && !readOnly ? (e, card) => drag.down(e, item, card) : undefined}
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

{#if drag.view}
	<div
		class="ghost"
		style:inline-size="{drag.view.width}px"
		style:transform="translate({drag.view.x}px, {drag.view.y}px) rotate(1.5deg)"
		data-testid="card-ghost"
		aria-hidden="true"
	>
		<span>{drag.view.item.name}</span>
		{#if drag.view.item.path.length > 0}<small>{drag.view.item.path.join(' › ')}</small>{/if}
	</div>
{/if}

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
	/* The card in hand. */
	.ghost {
		position: fixed;
		z-index: 40;
		inset-block-start: 0;
		inset-inline-start: 0;
		display: grid;
		gap: 4px;
		box-sizing: border-box;
		padding: var(--space-3);
		border: 1px solid var(--color-accent);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		box-shadow: 0 10px 28px rgb(0 0 0 / 0.24);
		font-weight: 500;
		pointer-events: none;
	}
	.ghost small {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 400;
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
	/* The board scrolls under the card in hand: a snap would pull it back. */
	.swipe.dragging {
		scroll-snap-type: none;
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
