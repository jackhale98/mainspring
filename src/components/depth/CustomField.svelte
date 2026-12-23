<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One of the plan's custom fields (phase-5.md release 6), with the plan's own name and a control of
	its kind: text, a note, a number, a date (the browser's picker) or a link. It only draws
	lib/inspector/custom-rows.ts and sends its edits.
-->
<script lang="ts">
	import { customEdit, type CustomField } from '../../lib/inspector/custom-rows';
	import type { FieldState } from '../../lib/inspector/field';
	import { fieldStrings as T } from '../../lib/strings-details';
	import CommitInput from '../inspector/CommitInput.svelte';
	import { getInspector } from '../inspector/context';
	import DateInput from '../inspector/DateInput.svelte';
	import Field from '../inspector/Field.svelte';

	let { field }: { field: CustomField } = $props();
	const { actions, showInText } = getInspector();

	const state = $derived<FieldState | undefined>(
		field.textOnly
			? { kind: 'text-only', reason: 'macro-call', at: field.textOnly.at }
			: field.from
				? {
						kind: 'inherited',
						text: field.value,
						from: field.from.name,
						fromName: field.from.name,
						at: field.from.at,
					}
				: undefined,
	);
	/** A link that a press may follow: a web address only. */
	const link = $derived(
		field.type === 'reference' && /^https?:\/\//i.test(field.value) ? field.value : null,
	);

	async function set(typed: string): Promise<boolean> {
		const e = customEdit(field, typed);
		return e !== null && (await actions.edit(e)).status === 'applied';
	}
</script>

<Field
	label={field.name}
	{state}
	off={field.textOnly?.perScenario ? T.custom.perScenario : null}
	onshow={showInText}
>
	{#snippet children({ id, disabled, describedby })}
		{#if field.type === 'date'}
			<DateInput
				{id}
				name={field.name}
				value={field.value}
				{disabled}
				{describedby}
				oncommit={set}
			/>
		{:else}
			<CommitInput
				{id}
				value={field.value}
				{disabled}
				{describedby}
				multiline={field.type === 'richtext'}
				inputmode={field.type === 'number' ? 'decimal' : undefined}
				oncommit={set}
			/>
		{/if}
	{/snippet}
</Field>
{#if link}
	<a href={link} target="_blank" rel="noopener noreferrer">{T.custom.open}</a>
{/if}

<style>
	a {
		display: inline-flex;
		align-items: center;
		min-block-size: var(--size-control);
		color: var(--color-accent);
		font-size: var(--text-sm);
	}
	/* Under the control, where the name is beside it (Field.svelte). */
	:global([data-beside]) a {
		margin-inline-start: calc(var(--beside, 0px) + var(--space-3));
	}
	a:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
