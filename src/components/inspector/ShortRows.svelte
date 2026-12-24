<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The short details' list (phase-4.md 39, T34 and T41), in the sheet of a phone or a tablet: the rows
	that always show, those the plan sets, and "Add a setting" for the rest, so none is missing. The
	caller draws each row's editor, and owns which rows are open and which were added, so that it can
	open one itself. Shared by a task's details and a person's.
-->
<script lang="ts" generics="K extends string">
	import { tick, untrack, type Snippet } from 'svelte';
	import type { SvelteSet } from 'svelte/reactivity';
	import type { RowFact } from '../../lib/inspector/rows';
	import { detailStrings as D } from '../../lib/strings-details';
	import DetailRow from './DetailRow.svelte';

	interface Props {
		rows: { readonly main: readonly RowFact<K>[]; readonly other: readonly RowFact<K>[] };
		/** The rows that are open. */
		open: SvelteSet<K>;
		/** The settings that keep their row while this selection lasts, also when they are cleared. */
		added: SvelteSet<K>;
		editor: Snippet<[K]>;
		/** What a row shows before its value's words. */
		lead?: Snippet<[string]> | undefined;
		/** A row with several fields in it: their names show beside them. */
		multi?: (key: K) => boolean;
	}
	let { rows, open, added, editor, lead, multi }: Props = $props();

	// What was set when the details opened keeps its row when it is cleared.
	$effect.pre(() => {
		for (const r of rows.other) if (!r.unset) untrack(() => added.add(r.key));
	});
	const shown = $derived([...rows.main, ...rows.other.filter((r) => !r.unset || added.has(r.key))]);
	const offers = $derived(rows.other.filter((r) => r.unset && !added.has(r.key)));
	let adding = $state(false);
	let list: HTMLDivElement | undefined = $state();

	async function add(key: K): Promise<void> {
		added.add(key);
		open.add(key);
		adding = false;
		await tick();
		const row = list?.querySelector<HTMLElement>(`[data-detail="${key}"]`);
		row?.querySelector('summary')?.focus();
		row?.scrollIntoView({ block: 'nearest' });
	}
</script>

<div class="rows" bind:this={list}>
	{#each shown as r (r.key)}
		<DetailRow
			name={r.key}
			label={r.label}
			value={r.value}
			{lead}
			muted={r.unset}
			fields={multi?.(r.key) ?? false}
			open={open.has(r.key)}
			onopen={(on) => void (on ? open.add(r.key) : open.delete(r.key))}
		>
			{@render editor(r.key)}
		</DetailRow>
	{/each}
	{#if offers.length > 0}
		<button
			type="button"
			class="line-button add"
			aria-expanded={adding}
			onclick={() => (adding = !adding)}
		>
			{adding ? D.addLess : D.add}
		</button>
		{#if adding}
			<ul class="offers">
				{#each offers as r (r.key)}
					<li>
						<button
							type="button"
							class="line-button"
							data-offer={r.key}
							onclick={() => void add(r.key)}
						>
							{r.label}
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</div>

<style>
	.rows,
	.offers {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.rows {
		border-block-start: 1px solid var(--color-border);
	}
	.line-button {
		inline-size: 100%;
		min-block-size: 3rem;
		padding: var(--space-2) 0;
		border: 0;
		border-block-end: 1px solid var(--color-border);
		background: transparent;
		color: var(--color-text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.line-button.add {
		color: var(--color-accent);
		font-weight: 600;
	}
	.offers .line-button {
		padding-inline-start: var(--space-4);
	}
	.line-button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
