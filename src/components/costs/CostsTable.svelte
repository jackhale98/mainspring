<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One table of the Costs view (ADR-0030): a name column that stays in place and amounts to its right. A tree
	opens and closes by its chevrons; a row that can be pressed opens its details. It is one tab stop: up and
	down move between rows, right and left open and close. A long one mounts only the rows in view, in the
	view's scroller.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { windowOf } from '../../lib/costs/view';
	import { costsViewStrings as S } from '../../lib/strings-costs-view';
	import Icon from '../Icon.svelte';
	import type { CostsRow } from '../../lib/costs/table';

	interface Props {
		label: string;
		/** The name column's head, and those of the amounts. */
		head: string;
		columns: readonly string[];
		rows: readonly CostsRow[];
		/** Levels are indented and rows may open. */
		tree?: boolean;
		rowHeight: number;
		/** The scroller's height, and how far it is scrolled past the head of this table. */
		viewport: number;
		scrolled: number;
		onopen?: ((id: string) => void) | undefined;
		ontoggle?: ((id: string) => void) | undefined;
		/** Scrolls the view so that the row at `index` is mounted. */
		onreveal: (top: number) => void;
		selected?: string | null;
	}
	let {
		label,
		head,
		columns,
		rows,
		tree = false,
		rowHeight,
		viewport,
		scrolled,
		onopen,
		ontoggle,
		onreveal,
		selected = null,
	}: Props = $props();

	const win = $derived(windowOf(rows.length, scrolled, viewport, rowHeight));
	const shown = $derived(rows.slice(win.start, win.end));

	/** The keys' place: the row that has the tab stop, while it is mounted; else the first that is. */
	let at = $state<string | null>(null);
	const reachable = (r: CostsRow): boolean => (onopen ? !r.fixed : r.expandable === true);
	const stop = $derived(
		(shown.find((r) => r.id === at && reachable(r)) ?? shown.find(reachable))?.id ?? null,
	);

	let body: HTMLTableSectionElement | undefined = $state();
	async function focusRow(index: number): Promise<void> {
		const row = rows[index];
		if (!row) return;
		at = row.id;
		if (index < win.start + 1 || index >= win.end - 1) {
			onreveal(Math.max(0, index * rowHeight - viewport / 2));
			await tick();
		}
		body?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.id)}"] [data-stop]`)?.focus();
	}

	function onkeydown(e: KeyboardEvent): void {
		const from = (e.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset.row;
		const index = rows.findIndex((r) => r.id === from);
		const row = rows[index];
		if (!row) return;
		const step = (by: 1 | -1): number => {
			for (let i = index + by; i >= 0 && i < rows.length; i += by) {
				if (reachable(rows[i]!)) return i;
			}
			return index;
		};
		if (e.key === 'ArrowDown') void focusRow(step(1));
		else if (e.key === 'ArrowUp') void focusRow(step(-1));
		else if (e.key === 'Home') void focusRow(rows.findIndex(reachable));
		else if (e.key === 'End') void focusRow(rows.findLastIndex(reachable));
		else if (e.key === 'ArrowRight' && row.expandable && !row.expanded) ontoggle?.(row.id);
		else if (e.key === 'ArrowLeft' && row.expandable && row.expanded) ontoggle?.(row.id);
		else if (e.key === 'ArrowLeft' && (row.level ?? 1) > 1) {
			const up = rows.findLastIndex((r, i) => i < index && (r.level ?? 1) < row.level!);
			if (up >= 0) void focusRow(up);
		} else return;
		e.preventDefault();
	}
</script>

<table class:tree aria-label={label} aria-rowcount={rows.length + 1} style:--row="{rowHeight}px">
	<thead>
		<tr aria-rowindex="1">
			<th scope="col" class="name">{head}</th>
			{#each columns as column, i (i)}<th scope="col" class="num">{column}</th>{/each}
		</tr>
	</thead>
	<!-- The keys are the rows'; the rows' buttons are the interactive elements. -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<tbody bind:this={body} {onkeydown}>
		{#if win.before > 0}
			<tr aria-hidden="true" class="gap" style:height="{win.before}px"></tr>
		{/if}
		{#each shown as row, i (row.id)}
			<tr data-row={row.id} aria-rowindex={win.start + i + 2} class:selected={selected === row.id}>
				<th scope="row" class="name">
					<span class="cell" style:--level={tree ? (row.level ?? 1) - 1 : 0}>
						{#if tree}
							{#if row.expandable}
								<button
									type="button"
									class="twisty"
									aria-expanded={row.expanded}
									aria-label={row.expanded ? S.view.collapse(row.name) : S.view.expand(row.name)}
									tabindex={!onopen && stop === row.id ? 0 : -1}
									data-stop={onopen ? undefined : ''}
									onclick={() => ontoggle?.(row.id)}
								>
									<Icon name={row.expanded ? 'chevronDown' : 'chevronRight'} size={14} />
								</button>
							{:else}
								<span class="twisty" aria-hidden="true"></span>
							{/if}
						{/if}
						<span class="words">
							<span class="line">
								{#if onopen && !row.fixed}
									<button
										type="button"
										class="open"
										title={row.name}
										tabindex={stop === row.id ? 0 : -1}
										data-stop=""
										onfocus={() => (at = row.id)}
										onclick={() => onopen(row.id)}>{row.name}</button
									>
								{:else}
									<span class="text" title={row.name}>{row.name}</span>
								{/if}
								{#if row.tag}<span class="tag">{row.tag}</span>{/if}
							</span>
							{#if row.sub}
								<!-- On a phone it runs on below the amount, which stands on the name's line.
								     Breaks between amounts, never inside one; a dot that would start a line is cut off. -->
								<span class="sub">
									<span class="parts">
										{#each row.sub.split(' · ') as part, k (k)}<span>{part}</span>{/each}
									</span>
								</span>
							{/if}
						</span>
					</span>
				</th>
				{#each row.cells as cell, j (j)}
					<td class="num" class:first={!!row.sub} class:over={row.over === j}>{cell}</td>
				{/each}
			</tr>
		{/each}
		{#if win.after > 0}
			<tr aria-hidden="true" class="gap" style:height="{win.after}px"></tr>
		{/if}
	</tbody>
</table>

<style>
	table {
		inline-size: 100%;
		border-collapse: separate;
		border-spacing: 0;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}
	th,
	td {
		box-sizing: border-box;
		block-size: var(--row);
		padding: 0 var(--space-3);
		border-block-end: 1px solid var(--color-border);
		background: var(--color-surface);
		white-space: nowrap;
	}
	th {
		font-weight: 400;
		text-align: start;
	}
	thead th {
		position: sticky;
		inset-block-start: 0;
		z-index: 2;
		block-size: 2rem;
		border-block-end-color: var(--color-border-strong);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.name {
		position: sticky;
		inset-inline-start: 0;
		z-index: 1;
		/* The column takes what the amounts leave, and cuts a long name. */
		inline-size: 100%;
		min-inline-size: var(--costs-name-min, 9rem);
		max-inline-size: 0;
		padding-inline-start: var(--space-4);
	}
	thead th.name {
		z-index: 3;
	}
	.num {
		text-align: end;
	}
	td:last-child,
	thead th:last-child {
		padding-inline-end: var(--space-4);
	}
	.over {
		color: var(--color-ruby-ink);
		font-weight: 600;
	}
	.gap {
		border: 0;
	}
	.cell {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-inline-size: 0;
		padding-inline-start: calc(var(--level) * var(--space-4));
	}
	.words {
		display: grid;
		min-inline-size: 0;
		flex: 1 1 0;
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	.open,
	.text {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* The whole name cell presses the row, not only the words of the name. */
	.open::after {
		content: '';
		position: absolute;
		inset: 0;
	}
	.twisty {
		position: relative;
		z-index: 1;
	}
	.open {
		min-block-size: 24px;
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	tbody tr:hover > * {
		background: var(--color-surface-sunken);
	}
	tr.selected > * {
		background: var(--color-surface-sunken);
		font-weight: 600;
	}
	.sub {
		display: block;
		overflow: hidden;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: 1.25;
	}
	/* Each amount has its dot before it, in a gutter; the first one of a line stands outside. */
	.parts {
		display: flex;
		flex-wrap: wrap;
		margin-inline-start: -1em;
	}
	.parts > span::before {
		content: '·';
		display: inline-block;
		inline-size: 1em;
		text-align: center;
	}
	.tag {
		flex: none;
		padding: 0 var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 400;
		line-height: 1.4;
	}
	.twisty {
		flex: none;
		display: inline-grid;
		place-items: center;
		inline-size: 24px;
		block-size: 24px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-text-muted);
	}
	button.twisty {
		cursor: pointer;
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
	/* Narrow: the amounts' heads wrap and the gutters shrink, so that the second line has room. */
	@container (max-width: 639px) {
		thead th.num {
			white-space: normal;
		}
		.name {
			padding-inline-start: var(--space-2);
		}
		.num {
			padding-inline-start: var(--space-1);
		}
		td:last-child,
		thead th:last-child {
			padding-inline-end: var(--space-3);
		}
		.cell {
			padding-inline-start: calc(var(--level) * var(--space-3));
		}
		.first {
			padding-block-start: 0.375rem;
			line-height: 24px;
			vertical-align: top;
		}
		.sub {
			inline-size: calc(
				100cqi - var(--space-2) - var(--level) * var(--space-3) - var(--before, 0px) -
					var(--space-3)
			);
		}
		/* The whole row presses it, not only its name. */
		.open::after {
			inset-inline-end: auto;
			inline-size: 100cqi;
		}
	}
	.tree {
		--before: calc(24px + var(--space-1));
	}
	@media (pointer: coarse) {
		.twisty {
			inline-size: 2rem;
			block-size: var(--size-tap);
		}
		.tree {
			--before: calc(2rem + var(--space-1));
		}
		.open {
			flex: 1 1 0;
		}
		button.twisty {
			min-inline-size: 2rem;
		}
	}
</style>
