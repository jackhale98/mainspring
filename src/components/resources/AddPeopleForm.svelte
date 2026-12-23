<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The add form (phase-3.md 7.1 W7, polish 36): the name is typed first, so the id follows it; a
	group asks for its first member too and is written with it. It opens under the buttons, over the
	table; Escape adds nothing. After an add the table moves the focus to the new row (`landing`).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { usableName } from '../../lib/resources/add';
	import { resourceStrings as R } from '../../lib/strings-resources';
	import type { ResourceTable } from './resource-table.svelte';

	interface Props {
		t: ResourceTable;
	}
	let { t }: Props = $props();

	const uid = $props.id();
	const group = $derived(t.adding === 'group');
	let addInput: HTMLInputElement | undefined = $state();
	let memberInput: HTMLInputElement | undefined = $state();

	$effect(() => {
		if (t.adding === null) return;
		void tick().then(() => addInput?.focus());
	});

	/** Escape in a field of the add form closes it and adds nothing. */
	function escape(e: KeyboardEvent): void {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		t.cancelAdd();
	}
	/** A group needs its first member (polish 36): Enter in the group's name goes on to that field. */
	async function submitAdd(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (t.adding === 'group' && usableName(memberInput?.value ?? '') === null) {
			memberInput?.focus();
			return;
		}
		await t.commitAdd(addInput?.value ?? '', memberInput?.value ?? '');
	}
</script>

<form class="adding" onsubmit={submitAdd} data-testid="add-form">
	<label for="{uid}-name">{group ? R.table.nameGroup : R.table.namePerson}</label>
	<div class="line">
		<input
			id="{uid}-name"
			bind:this={addInput}
			type="text"
			autocomplete="off"
			enterkeyhint={group ? 'next' : 'done'}
			onkeydown={escape}
		/>
		{#if !group}{@render buttons()}{/if}
	</div>
	{#if group}
		<label for="{uid}-member">{R.table.firstMember}</label>
		<div class="line">
			<input
				id="{uid}-member"
				bind:this={memberInput}
				type="text"
				autocomplete="off"
				enterkeyhint="done"
				data-testid="add-member"
				onkeydown={escape}
			/>
			{@render buttons()}
		</div>
	{/if}
</form>
{#snippet buttons()}
	<button type="submit" class="primary">{R.table.create}</button>
	<button type="button" onclick={() => t.cancelAdd()}>{R.table.cancel}</button>
{/snippet}

<style>
	.adding {
		flex: none;
		display: grid;
		gap: var(--space-1);
		padding: var(--space-2) var(--space-3);
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface);
		color: var(--color-gantt-text);
		font-size: var(--text-sm);
	}
	.line + label {
		margin-block-start: var(--space-2);
	}
	/* A wide view: a field as wide as a name, not as the chart. */
	.line {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		max-inline-size: 32rem;
	}
	button {
		display: inline-flex;
		align-items: center;
		min-block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-gantt-chip);
		color: var(--color-gantt-text);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}
	button:hover {
		background: var(--color-gantt-inset);
	}
	.primary {
		border-color: var(--color-gantt-accent);
		background: var(--color-gantt-accent);
		color: var(--color-gantt-accent-text);
	}
	button:focus-visible,
	input:focus-visible {
		outline: 3px solid var(--color-gantt-accent);
		outline-offset: 2px;
	}
	input {
		flex: 1 1 10rem;
		min-inline-size: 0;
		min-block-size: var(--size-control);
		box-sizing: border-box;
		padding: 0 var(--space-3);
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-gantt-surface);
		color: var(--color-gantt-text);
		font: inherit;
		font-size: max(16px, var(--text-md));
	}
</style>
