<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Above the table of the Costs view (ADR-0030): the plan's totals, and the tasks with work and no account,
	which count nothing until one press gives them the first cost account.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Tile } from '../../lib/costs/table';
	import type { AppState } from '../../lib/state/app.svelte';
	import { costEdit } from '../../lib/state/costs-actions';
	import { costsViewStrings as S } from '../../lib/strings-costs-view';
	import { giveAccounts } from '../../lib/tjp/edit/costs-read';
	import { textRead } from './read.svelte';

	interface Props {
		app: AppState;
		tiles: readonly Tile[];
		/** The ids of the tasks without an account. */
		without: readonly string[];
		/** Opens a task's details. */
		onopen: (id: string) => void;
		/** The tasks have their accounts: the button goes with the notice. */
		ongiven: () => void;
		/** A narrow view's "Budget from", under the totals. */
		from?: Snippet | undefined;
	}
	let { app, tiles, without, onopen, ongiven, from }: Props = $props();

	const giving = textRead(
		() => app,
		() => `${app.planKey} ${without.join(' ')}`,
		(ws, index) => (without.length > 0 ? { intent: giveAccounts(ws, index, without) } : null),
	);
	const names = $derived(new Map(app.run?.lastGood?.result.tasks.map((t) => [t.id, t.name])));
	let listed = $state(false);
	let busy = $state(false);
	async function give(): Promise<void> {
		const intent = giving.value?.intent;
		if (!intent || busy) return;
		busy = true;
		const ok = await costEdit(app, intent, S.edit.given(without.length));
		busy = false;
		if (ok) ongiven();
	}
	/** Amounts from ten millions up need more room than a third of a small phone. */
	const long = $derived(tiles.some((t) => t.value.length > 10));
</script>

<dl class="totals" class:long aria-label={S.view.totals} data-testid="costs-totals">
	{#each tiles as tile (tile.name)}
		<div>
			<dt>{tile.name}</dt>
			<dd class:over={tile.over}>{tile.value}</dd>
		</div>
	{/each}
</dl>
{@render from?.()}
{#if without.length > 0}
	<div class="without" data-testid="costs-without">
		<div class="said">
			<p>
				<strong>{S.view.without(without.length)}.</strong>
				{S.view.withoutNote(without.length)}
			</p>
			{#if giving.value && !giving.value.intent}
				<p class="note">{S.view.textOnly}</p>
			{/if}
		</div>
		<div class="acts">
			<button type="button" class="plain" aria-expanded={listed} onclick={() => (listed = !listed)}
				>{S.view.showTasks}</button
			>
			{#if giving.value?.intent}
				<button
					type="button"
					class="act"
					data-testid="costs-give"
					disabled={app.readOnly || busy}
					onclick={give}>{S.view.give(without.length)}</button
				>
			{/if}
		</div>
		{#if listed}
			<ul>
				{#each without.slice(0, 50) as id (id)}
					<li>
						<button type="button" class="plain" onclick={() => onopen(id)}
							>{names.get(id) ?? id}</button
						>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}

<style>
	.totals {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3) var(--space-8);
		margin: 0;
		padding: var(--space-4);
	}
	.totals div {
		display: grid;
		gap: 2px;
	}
	dt {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	dd {
		margin: 0;
		font-size: var(--text-lg);
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		white-space: nowrap;
	}
	dd.over {
		color: var(--color-ruby-ink);
	}
	@container (max-width: 639px) {
		.totals {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: var(--space-3) var(--space-2);
			padding: var(--space-3) var(--space-4);
		}
		.totals.long {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		dd {
			font-size: var(--text-md);
			overflow-wrap: anywhere;
			white-space: normal;
		}
	}
	.without {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-4);
		margin: 0 var(--space-4) var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
	}
	.said {
		flex: 1 1 16rem;
	}
	.said p {
		margin: 0;
	}
	.said .note {
		color: var(--color-text-muted);
	}
	.acts {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-inline-start: auto;
	}
	ul {
		flex: 1 1 100%;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		max-block-size: 12rem;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	button {
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		font: inherit;
		text-align: center;
		cursor: pointer;
	}
	.plain {
		background: none;
		color: var(--color-accent);
		text-decoration: underline;
	}
	ul .plain {
		padding-inline: var(--space-1);
		text-align: start;
	}
	.act {
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.act:disabled {
		opacity: 0.5;
		cursor: default;
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
</style>
