<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The list of the Reports view: the plan's own reports, the ready-made ones and the calendar file. Its bar,
	heading and buttons have the view's styles (ReportsView.svelte).
-->
<script lang="ts">
	import type { ReportInfo } from '../../engine/reports-protocol';
	import { CALENDAR_FILE, readyId, type ReadyKind } from '../../lib/reports/ready';
	import { reportsStrings as S } from '../../lib/strings-reports';
	import Icon from '../Icon.svelte';

	interface Props {
		/** The list is all there is on screen: a press leads to the report. */
		narrow: boolean;
		/** The plan's own reports; null until TaskJuggler has read the plan. */
		own: readonly ReportInfo[] | null;
		kinds: readonly ReadyKind[];
		chosen: string | null;
		titleId: string | undefined;
		/** What stands where the plan's own reports will be, while they are not known. */
		note: string;
		/** Leads out of the view (a phone). */
		onback: (() => void) | null;
		onchoose: (id: string) => void;
	}
	let { narrow, own, kinds, chosen, titleId, note, onback, onchoose }: Props = $props();
</script>

{#snippet row(id: string, name: string)}
	<li>
		<button
			type="button"
			class="row"
			data-report={id}
			aria-current={!narrow && chosen === id ? 'true' : undefined}
			onclick={() => onchoose(id)}
		>
			<span class="name">{name}</span>
			{#if narrow}<Icon name="chevronRight" size={16} />{/if}
		</button>
	</li>
{/snippet}

<div class="side" class:narrow>
	<div class="bar">
		{#if onback}
			<button type="button" class="back" data-testid="reports-back" onclick={onback}>
				<Icon name="chevronLeft" size={18} /><span class="sr-only">{S.back}</span>
			</button>
		{/if}
		<h2 id={titleId}>{S.title}</h2>
	</div>
	<nav aria-label={S.list}>
		{#if own === null || own.length > 0}
			<h3>{S.own}</h3>
			{#if own}
				<ul>
					{#each own as r (r.id)}{@render row(r.id, r.title ?? r.name)}{/each}
				</ul>
			{:else}
				<p class="note">{note}</p>
			{/if}
		{/if}
		<h3>{S.ready}</h3>
		<ul>
			{#each kinds as k (k)}{@render row(readyId(k), S.name[k])}{/each}
			{@render row(CALENDAR_FILE, S.calendar.title)}
		</ul>
	</nav>
</div>

<style>
	.side {
		display: flex;
		flex: none;
		flex-direction: column;
		inline-size: 13.5rem;
		min-block-size: 0;
		border-inline-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface);
	}
	.side.narrow {
		flex: 1 1 0;
		border: 0;
	}
	nav {
		flex: 1 1 0;
		min-block-size: 0;
		overflow: auto;
		padding: var(--space-2) var(--space-2) var(--space-4);
	}
	h3 {
		margin: var(--space-3) var(--space-2) var(--space-1);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 600;
	}
	ul {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		inline-size: 100%;
		min-block-size: var(--size-control);
		padding: var(--space-1) var(--space-2);
		border: 0;
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.row:hover {
		background: var(--color-gantt-row-hover);
	}
	.row[aria-current] {
		background: var(--color-gantt-row-selected);
		font-weight: 600;
	}
	.name {
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.note {
		margin: 0;
		padding: var(--space-1) var(--space-2);
		color: var(--color-text-muted);
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
</style>
