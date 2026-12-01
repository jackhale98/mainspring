<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What each side of a merge changed (phase-4.md 26: "the new messages with both sides' edits"; T14
	part two): per file, the lines your side changed and the lines the other side changed, as
	"before" and "after" blocks, under one disclosure so that the panel stays short. Words say which
	side and which block; the sign in front of a line is decoration. It only shows: the merge is
	already in the text (views never change the schedule).
-->
<script lang="ts">
	import type { EditRow, SideChange } from '../../lib/sync/review-view';
	import { syncStrings as S } from '../../lib/strings-sync';

	interface Props {
		rows: readonly EditRow[];
		/** Whose text the other side is: GitHub or the folder. */
		place: 'github' | 'folder';
	}
	let { rows, place }: Props = $props();

	const theirs = $derived(S.review.sideTheirs[place]);
</script>

{#snippet side(name: string, c: SideChange | null)}
	{#if c}
		<div class="side" data-testid="review-side">
			<h5>{name}</h5>
			{#if c.kind === 'added'}
				<p>{S.review.added}</p>
			{:else if c.kind === 'removed'}
				<p>{S.review.removed}</p>
			{:else}
				<p class="from">{S.review.fromLine(c.line)}</p>
				<p class="label">{S.review.before}</p>
				<pre class="rm">{#if c.removed.length === 0}<span class="none">{S.review.none}</span
						>{:else}{#each c.removed as l, i (i)}<span class="l">{l}</span>{/each}{/if}</pre>
				<p class="label">{S.review.after}</p>
				<pre class="add">{#if c.added.length === 0}<span class="none">{S.review.none}</span
						>{:else}{#each c.added as l, i (i)}<span class="l">{l}</span>{/each}{/if}</pre>
				{#if c.hidden > 0}<p class="from">{S.review.more(c.hidden)}</p>{/if}
			{/if}
		</div>
	{/if}
{/snippet}

{#if rows.length > 0}
	<details class="edits" data-testid="review-edits">
		<summary>{S.review.edits}</summary>
		{#each rows as r (r.file)}
			<div class="file" data-testid="review-file">
				<h4>{r.file}</h4>
				{@render side(S.review.sideMine, r.mine)}
				{@render side(theirs, r.theirs)}
			</div>
		{/each}
	</details>
{/if}

<style>
	.edits {
		font-size: var(--text-sm);
	}
	summary {
		display: flex;
		align-items: center;
		min-block-size: var(--size-control);
		font-weight: 600;
		cursor: pointer;
	}
	summary:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.file {
		display: grid;
		gap: var(--space-2);
		padding-block: var(--space-2);
		border-block-start: 1px solid var(--color-border);
	}
	h4,
	h5 {
		margin: 0;
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}
	h5 {
		color: var(--color-text-muted);
		font-weight: 600;
	}
	p {
		margin: 0;
	}
	.from,
	.label {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.side {
		display: grid;
		gap: var(--space-1);
		min-inline-size: 0;
	}
	pre {
		display: grid;
		margin: 0;
		padding: var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		overflow-x: auto;
	}
	.l {
		white-space: pre;
	}
	.rm .l::before {
		content: '− ';
		color: var(--color-ruby);
	}
	.add .l::before {
		content: '+ ';
		color: var(--color-status-ok);
	}
	.none {
		color: var(--color-text-muted);
	}
</style>
