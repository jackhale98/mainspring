<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	"Replace with" (phase-5.md release 6): another person on all of a person's tasks, in one edit; the
	one replaced stays in the plan. It only draws lib/resources/placeholder-edit.ts and sends its edit.
-->
<script lang="ts">
	import { replaceEdit, type PlaceholderFacts } from '../../lib/resources/placeholder-edit';
	import { placeholderStrings as S } from '../../lib/strings-placeholder';
	import { getInspector } from '../inspector/context';
	import Field from '../inspector/Field.svelte';
	import Select from '../ui/Select.svelte';

	let { facts }: { facts: PlaceholderFacts } = $props();
	const { app, actions } = getInspector();

	async function replace(id: string, select: HTMLSelectElement): Promise<void> {
		const to = facts.others.find((p) => p.id === id);
		if (to) await actions.edit(replaceEdit(facts, to));
		select.value = '';
	}
</script>

<Field label={S.replace}>
	{#snippet children({ id })}
		<Select
			{id}
			data-testid="replace-with"
			value=""
			disabled={app.readOnly}
			options={[
				{ value: '', label: S.choose },
				...facts.others.map((p) => ({ value: p.id, label: p.name })),
			]}
			onchange={replace}
		/>
	{/snippet}
</Field>
