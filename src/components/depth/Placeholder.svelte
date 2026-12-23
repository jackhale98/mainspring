<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A person's "Placeholder" setting (phase-5.md release 6): the mark for somebody not chosen yet. A
	placeholder has "Replace with" among their first fields; for anybody else it is in here. It only
	draws lib/resources/placeholder-edit.ts and sends its edits.
-->
<script lang="ts">
	import { markEdit, type PlaceholderFacts } from '../../lib/resources/placeholder-edit';
	import { placeholderStrings as S } from '../../lib/strings-placeholder';
	import { getInspector } from '../inspector/context';
	import ReplaceWith from './ReplaceWith.svelte';

	let { facts }: { facts: PlaceholderFacts } = $props();
	const { app, actions } = getInspector();
	const uid = $props.id();

	async function mark(e: Event & { currentTarget: HTMLInputElement }): Promise<void> {
		const box = e.currentTarget;
		if ((await actions.edit(markEdit(facts, box.checked))).status !== 'applied')
			box.checked = facts.marked;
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
	{#if !facts.marked && facts.canReplace}<ReplaceWith {facts} />{/if}
</div>

<style>
	.placeholder {
		display: grid;
		gap: var(--space-2);
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
	}
	.check input {
		flex: none;
		inline-size: 20px;
		block-size: 20px;
		margin: 0;
		accent-color: var(--color-accent);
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
