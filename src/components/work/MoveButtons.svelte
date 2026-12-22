<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- The moves of an opened card: done first in rank, the next step in the accent (phase-5.md section 6). -->
<script lang="ts">
	import { workStrings as S } from '../../lib/strings-work';
	import type { BoardColumn } from '../../lib/work/types';

	interface Props {
		column: BoardColumn;
		/** It has nothing between open and done: a milestone. */
		twoSteps?: boolean;
		/** Why they cannot be pressed now: the id of the text that says it. */
		blocked?: string | undefined;
		onmove: (to: BoardColumn) => void;
	}
	let { column, twoSteps = false, blocked, onmove }: Props = $props();

	// Done first: it is what a person does most. Then on to the work, then back.
	const ORDER: readonly BoardColumn[] = ['doing', 'done', 'todo'];
	const moves = $derived(ORDER.filter((c) => c !== column && !(twoSteps && c === 'doing')));
	const primary = $derived(column === 'todo' && !twoSteps ? 'doing' : 'done');
	const label = (to: BoardColumn): string =>
		to === 'doing' && column === 'done' ? S.reopen : S.move[to];
</script>

<div class="moves">
	{#each moves as to (to)}
		<button
			type="button"
			data-act={to}
			class:primary={to === primary}
			aria-disabled={blocked ? 'true' : undefined}
			aria-describedby={blocked}
			onclick={() => !blocked && onmove(to)}>{label(to)}</button
		>
	{/each}
</div>

<style>
	.moves {
		display: flex;
		gap: var(--space-3);
	}
	.moves button {
		flex: 1 1 0;
		display: inline-grid;
		place-items: center;
		min-block-size: var(--size-tap);
		padding-inline: var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.moves .primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button[aria-disabled='true'] {
		opacity: 0.55;
		cursor: not-allowed;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	:global(.card) .moves button {
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
	}
	@media (pointer: coarse) {
		:global(.card) .moves button {
			min-block-size: var(--size-tap);
		}
	}
</style>
