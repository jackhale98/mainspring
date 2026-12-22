<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The groups of a list or a board of the Work view (phase-5.md section 6), for tasks and for issues: the owner
	draws the rows. A list has headings that stay at the top, carry their counts and shut. A board (`columns`)
	has its three columns side by side at every width, each scrolling by itself. Where they do not fit
	(`swipe`: a phone, a narrow panel) a column takes most of the width, the next one shows at the edge, and a
	swipe goes from one to the next. A card is dragged from one to another with a mouse, or held for a moment
	with a finger and then dragged (card-drag.svelte.ts), to the columns that take it.

	A long group is drawn a few rows a frame, from the top, so a big plan does not hold up a press. Not with
	`content-visibility`: Safari's engine left cards of the board empty that were on the screen.
-->
<script lang="ts" generics="T">
	import type { Snippet } from 'svelte';
	import { workStrings as S } from '../../lib/strings-work';
	import Icon from '../Icon.svelte';
	import { CardDrag } from './card-drag.svelte';
	import type { CardGroup, CardHandle } from './types';

	interface Props {
		groups: readonly CardGroup<T>[];
		columns: boolean;
		swipe: boolean;
		/** Cards move: by a drag here, and by the row's own buttons. */
		movable: boolean;
		idOf: (item: T) => string;
		/** The name and the group of a card in hand. */
		titleOf: (item: T) => { name: string; path: string };
		takes: (item: T, column: string) => boolean;
		onmove: (item: T, column: string) => void;
		isShut: (group: string) => boolean;
		toggle: (group: string) => void;
		row: Snippet<[T, CardHandle]>;
		/** Over the rows of the first group of a list, or of the first column. */
		first?: Snippet | undefined;
		/** Under a group's rows. */
		last?: Snippet<[string]> | undefined;
	}
	let {
		groups,
		columns,
		swipe,
		movable,
		idOf,
		titleOf,
		takes,
		onmove,
		isShut,
		toggle,
		row,
		first,
		last,
	}: Props = $props();
	const uid = $props.id();

	/** The row that has the focus, or had it last: its list's tab stop. */
	let focused = $state<string | null>(null);
	const stopOf = (g: CardGroup<T>): string | undefined => {
		const ids = g.items.map(idOf);
		return ids.find((i) => i === focused) ?? ids[0];
	};

	/** Rows of each group in its first frame, about a screen of them, and in every one after it. */
	const FIRST = 12;
	const MORE = 8;
	let drawn = $state.raw<Readonly<Record<string, number>>>({});
	const limitOf = (group: string): number => drawn[group] ?? FIRST;
	$effect.pre(() => {
		void columns;
		drawn = {};
	});
	$effect(() => {
		const long = groups.filter((g) => (columns || !isShut(g.id)) && limitOf(g.id) < g.items.length);
		if (long.length === 0) return;
		const next = Object.fromEntries(long.map((g) => [g.id, limitOf(g.id) + MORE]));
		const frame = requestAnimationFrame(() => (drawn = { ...drawn, ...next }));
		return () => cancelAnimationFrame(frame);
	});

	let el: HTMLDivElement | undefined = $state();
	const drag = new CardDrag<T>({
		scroller: () => el,
		takes: (item, column) => takes(item, column),
		drop: (item, column) => onmove(item, column),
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
	{#if first && !columns}{@render first()}{/if}
	{#each groups as g, n (g.id)}
		{@const shut = !columns && isShut(g.id)}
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
						onclick={() => {
							drawn = { ...drawn, [g.id]: FIRST };
							toggle(g.id);
						}}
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
				{#if !shut}
					{#if first && columns && n === 0}{@render first()}{/if}
					{#if g.items.length === 0}
						<p class="none">{S.none}</p>
					{:else}
						{@const stop = stopOf(g)}
						<ul>
							{#each g.items.slice(0, limitOf(g.id)) as item (idOf(item))}
								{@const id = idOf(item)}
								{@render row(item, {
									card: columns,
									held: drag.view !== null && idOf(drag.view.item) === id,
									onpick: columns && movable ? (e, card) => drag.down(e, item, card) : undefined,
									stop: stop === id,
									onfocus: () => (focused = id),
								})}
							{/each}
						</ul>
					{/if}
					{@render last?.(g.id)}
				{/if}
			</div>
		</section>
	{/each}
</div>

{#if drag.view}
	{@const t = titleOf(drag.view.item)}
	<div
		class="ghost"
		style:inline-size="{drag.view.width}px"
		style:transform="translate({drag.view.x}px, {drag.view.y}px) rotate(1.5deg)"
		data-testid="card-ghost"
		aria-hidden="true"
	>
		<span>{t.name}</span>
		{#if t.path}<small>{t.path}</small>{/if}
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
