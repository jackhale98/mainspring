<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The four date constraints of a task (phase-2.md 9.3): `start`, `end`, `minstart` and `maxend`,
	in the project's time zone, each with the browser's own date picker (DateInput.svelte). An
	empty field has no such statement; emptying a field removes it. `start` and `end` fix the task,
	which is a constraint, so the field says so; the first one added also gets a toast warning, once
	per browser (ADR-0008 #2). The edit API checks the value (inside the project frame, aligned to
	the timing resolution) and refuses a bad one with its reason.
-->
<script lang="ts">
	import { dateEdit, type DateAttr } from '../../lib/inspector/edit';
	import type { TaskDetails } from '../../lib/inspector/task';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { fieldStrings as T } from '../../lib/strings-details';
	import { getInspector } from './context';
	import DateInput from './DateInput.svelte';
	import Field from './Field.svelte';

	/** `only`: that field alone, in its row of the short details. */
	let { d, only }: { d: TaskDetails; only?: DateAttr } = $props();
	const { actions, showInText } = getInspector();

	const ALL: ReadonlyArray<{ attr: DateAttr; hint: string }> = [
		{ attr: 'start', hint: S.constraintStart },
		{ attr: 'end', hint: T.constraintEnd },
		{ attr: 'minstart', hint: T.constraintBound },
		{ attr: 'maxend', hint: T.constraintBound },
	];

	const FIELDS = $derived(only ? ALL.filter((f) => f.attr === only) : ALL);

	const commit = (attr: DateAttr) => async (text: string) =>
		(await actions.edit(dateEdit(d, attr, text))).status === 'applied';
</script>

<div class="dates" class:one={only !== undefined}>
	{#each FIELDS as f (f.attr)}
		{@const state = d[f.attr]}
		<Field
			label={S.field[f.attr]}
			{state}
			hint={state.kind === 'own' || state.kind === 'inherited' ? f.hint : null}
			onshow={showInText}
		>
			{#snippet children({ id, disabled, describedby })}
				<DateInput
					{id}
					name={S.field[f.attr]}
					value={state.kind === 'own' || state.kind === 'inherited' ? state.text : ''}
					{disabled}
					{describedby}
					oncommit={commit(f.attr)}
				/>
			{/snippet}
		</Field>
	{/each}
	<p class="note">{T.dateHint}</p>
</div>

<style>
	.dates {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-3);
		align-items: start;
	}
	.note {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.dates.one,
	:global([data-beside]) .dates {
		grid-template-columns: minmax(0, 1fr);
	}
	@media (max-width: 22rem) {
		.dates {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
