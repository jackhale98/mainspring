<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A person's "Placeholder" setting (phase-5.md release 6): the mark for somebody not chosen yet, and
	"Replace with", which puts another person on all of their tasks in one edit; they stay in the plan.
	It only draws lib/resources/placeholder-edit.ts and sends its edits.
-->
<script lang="ts">
	import {
		markEdit,
		replaceEdit,
		type PlaceholderFacts,
	} from '../../lib/resources/placeholder-edit';
	import { placeholderStrings as S } from '../../lib/strings-placeholder';
	import { getInspector } from '../inspector/context';
	import Select from '../ui/Select.svelte';

	let { facts }: { facts: PlaceholderFacts } = $props();
	const { app, actions } = getInspector();
	const uid = $props.id();

	async function mark(e: Event & { currentTarget: HTMLInputElement }): Promise<void> {
		const box = e.currentTarget;
		if ((await actions.edit(markEdit(facts, box.checked))).status !== 'applied')
			box.checked = facts.marked;
	}
	async function replace(id: string, select: HTMLSelectElement): Promise<void> {
		const to = facts.others.find((p) => p.id === id);
		if (to) await actions.edit(replaceEdit(facts, to));
		select.value = '';
	}
</script>

<div class="placeholder">
	<label class="check">
		<input
			type="checkbox"
			checked={facts.marked}
			disabled={facts.from !== null || app.readOnly}
			aria-describedby={facts.from === null ? undefined : `${uid}-from`}
			onchange={mark}
		/>
		{S.mark}
	</label>
	{#if facts.from !== null}<p id="{uid}-from">{S.from(facts.from)}</p>{/if}
	<div class="replace">
		<label for="{uid}-to">{S.replace}</label>
		<Select
			id="{uid}-to"
			data-testid="replace-with"
			value=""
			disabled={facts.tasks === 0 || facts.others.length === 0 || app.readOnly}
			aria-describedby="{uid}-tasks"
			options={[
				{ value: '', label: S.choose },
				...facts.others.map((p) => ({ value: p.id, label: p.name })),
			]}
			onchange={replace}
		/>
		<p id="{uid}-tasks">{S.on(facts.tasks)}</p>
	</div>
</div>

<style>
	.placeholder,
	.replace {
		display: grid;
		gap: var(--space-3);
	}
	.replace {
		gap: var(--space-1);
	}
	.replace label {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--control-h-sm);
	}
	p {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	@media (pointer: coarse) {
		.check {
			min-block-size: var(--size-tap);
		}
		.check input {
			inline-size: 24px;
			block-size: 24px;
		}
	}
</style>
