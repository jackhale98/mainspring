<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The limits of a task or a person (phase-5.md release 6), under their "Limits" row: an amount per
	day, week and month, and in total for a task. A limit from a group says where from; the first own
	one keeps the others (the edit does). What TaskJuggler does not enforce, or has conditions, is
	shown and left to the text. It only draws lib/inspector/limit-rows.ts and sends its edits.
-->
<script lang="ts">
	import { limitEdit, type Amount, type LimitFacts } from '../../lib/inspector/limit-rows';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { fieldStrings as T } from '../../lib/strings-details';
	import CommitInput from '../inspector/CommitInput.svelte';
	import { getInspector } from '../inspector/context';
	import Field from '../inspector/Field.svelte';

	let { facts }: { facts: LimitFacts } = $props();
	const { actions, showInText, short } = getInspector();

	async function set(limit: Amount, typed: string): Promise<boolean> {
		const e = limitEdit(facts, limit, typed);
		return e !== null && (await actions.edit(e)).status === 'applied';
	}
</script>

<div class="limits" data-beside={short ? 'sheet' : undefined}>
	{#if facts.textOnly}
		{@const at = facts.textOnly}
		<p class="note">{S.textOnly['macro-call']}</p>
		<button type="button" class="link" onclick={() => showInText(at)}>{S.showInText}</button>
	{:else}
		{#if facts.from !== null}<p class="note">{T.limits.from(facts.from)}</p>{/if}
		{#each facts.items as item (item.limit)}
			<Field label={T.limits.per[item.limit]}>
				{#snippet children({ id, describedby })}
					<div class="amount">
						<CommitInput
							{id}
							value={item.value}
							disabled={item.locked}
							placeholder={T.limits.none}
							inputmode="decimal"
							{describedby}
							mono
							oncommit={(v) => set(item.limit, v)}
						/>
					</div>
				{/snippet}
			</Field>
		{/each}
		{#if facts.group}<p class="note">{T.limits.each}</p>{/if}
		{#each facts.above as text (text)}<p class="note">{text}</p>{/each}
		{#each facts.fixed as f (f.text)}
			<div class="fixed">
				<p class="note">{f.text}</p>
				<button type="button" class="link" onclick={() => showInText(f.at)}>{S.showInText}</button>
			</div>
		{/each}
	{/if}
</div>

<style>
	.limits {
		display: grid;
		gap: var(--space-2);
	}
	/* An amount of hours: no wider than it needs. */
	.amount {
		display: grid;
		max-inline-size: 7rem;
	}
	.note {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.fixed {
		display: grid;
		justify-items: start;
	}
	.link {
		justify-self: start;
		min-block-size: 24px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-xs);
		text-decoration: underline;
		cursor: pointer;
	}
	.link:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		.link {
			min-block-size: var(--size-tap);
		}
	}
</style>
