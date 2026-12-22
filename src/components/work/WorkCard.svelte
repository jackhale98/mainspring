<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One row of a list or card of a board: the frame that a task (WorkRow) and an issue (IssueRow) share
	(phase-5.md section 6). A press opens it in place, right under the finger. The header is a `div` with
	the button role: a press on it can also become a drag. The keys are the view's (card-list.ts).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { CardHandle } from './types';

	interface Props extends CardHandle {
		/** What the list knows it by (`data-card`), and what the app does (`data-key`). */
		id: string;
		key: string;
		/** The column it stands in. */
		column: string;
		name: string;
		/** Under the name on a card. */
		path?: string;
		open: boolean;
		/** Shift and an arrow move it. */
		movable: boolean;
		/** Says what the opened part is. */
		label: string;
		onpress: () => void;
		/** Before the name. */
		lead?: Snippet | undefined;
		meta: Snippet;
		more: Snippet;
	}
	let {
		id,
		key,
		column,
		name,
		path = '',
		open,
		movable,
		label,
		card,
		held,
		onpick,
		stop,
		onfocus,
		onpress,
		lead,
		meta,
		more,
	}: Props = $props();
	const uid = $props.id();
</script>

<li class="row" class:card class:open class:held data-card={id} data-column={column}>
	<!-- svelte-ignore a11y_click_events_have_key_events (the view handles the keys of every row) -->
	<div
		class="head"
		data-key={key}
		role="button"
		tabindex={stop ? 0 : -1}
		aria-expanded={open}
		aria-controls={open ? `${uid}-more` : undefined}
		aria-keyshortcuts={card && movable ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined}
		class:grab={onpick !== undefined}
		onpointerdown={(e) => onpick?.(e, e.currentTarget.parentElement as HTMLElement)}
		onclick={onpress}
		{onfocus}
	>
		<span class="name">{@render lead?.()}{name}</span>
		{#if card && path}<span class="path">{path}</span>{/if}
		<span class="meta">{@render meta()}</span>
	</div>
	{#if open}
		<div class="more" id="{uid}-more" role="group" aria-label={label}>{@render more()}</div>
	{/if}
</li>

<style>
	.row {
		border-block-end: 1px solid var(--color-gantt-border);
	}
	.row.open {
		background: var(--color-row-selected);
	}
	.head {
		display: flex;
		/* A long line of facts goes below the name instead of squeezing it. */
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--space-3);
		min-block-size: 48px;
		padding: var(--space-2) var(--space-4);
		cursor: pointer;
	}
	@media (hover: hover) {
		.row:not(.open) .head:hover {
			background: var(--color-row-hover);
		}
	}
	.head:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
		border-radius: var(--radius-sm);
	}
	.name {
		flex: 1 1 8rem;
		min-inline-size: 0;
		overflow: hidden;
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.open .name {
		white-space: normal;
		overflow-wrap: anywhere;
	}

	.meta {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-muted);
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}

	.path {
		min-inline-size: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.more {
		display: grid;
		gap: var(--space-3);
		max-inline-size: 28rem;
		padding: 0 var(--space-4) var(--space-4);
	}

	/* A card of the board. */
	.card {
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	.card.held {
		opacity: 0.4;
	}
	/* A held finger picks the card up: no text selection and no menu of the browser's. */
	.grab {
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.card.open {
		border-color: var(--color-accent);
	}
	.card .head {
		display: grid;
		gap: 4px;
		padding: var(--space-3);
		border-radius: var(--radius-md);
	}
	.card .name {
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.card .path {
		overflow: hidden;
		font-size: var(--text-xs);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.card .meta {
		flex-wrap: wrap;
		gap: 0 var(--space-2);
		min-block-size: 22px;
		font-size: var(--text-xs);
	}

	.card .more {
		padding: 0 var(--space-3) var(--space-3);
	}
</style>
