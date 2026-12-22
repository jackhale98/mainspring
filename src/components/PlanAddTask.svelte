<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A new task on the phone's Plan tab, in place (phase-4.md 39, T38): its name, typed under the task it
	goes after or into, or at the end of the list. Enter or Add adds it (one `addTask` edit with the
	name, so the id follows it) and the field is ready for the next one, after the task just added.
	Escape or the cross ends it. A lazy chunk with the Plan tab.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { AddMode } from '../lib/gantt/add-task';
	import { strings } from '../lib/strings';
	import Icon from './Icon.svelte';

	interface Props {
		mode: AddMode;
		/** The selected task's name; null: the task goes to the end of the plan. */
		beside: string | null;
		onadd: (mode: AddMode, name: string) => Promise<string | null>;
		onclose: () => void;
	}
	let { mode, beside, onadd, onclose }: Props = $props();

	const S = strings.outline.adding;
	const label = $derived(
		beside === null ? S.end : mode === 'subtask' ? S.subtask(beside) : S.after(beside),
	);
	const uid = $props.id();
	let field: HTMLInputElement | undefined = $state();
	let name = $state('');
	let busy = $state(false);

	onMount(() => {
		field?.focus({ preventScroll: true });
		field?.closest('form')?.scrollIntoView({ block: 'nearest' });
	});

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const typed = name.trim();
		if (busy || typed === '') return field?.focus();
		busy = true;
		try {
			if ((await onadd(mode, typed)) !== null) name = '';
		} finally {
			busy = false;
			field?.focus({ preventScroll: true });
		}
	}
</script>

<form onsubmit={submit} data-testid="plan-add-task">
	<label for="{uid}-name">{label}</label>
	<div class="line">
		<input
			id="{uid}-name"
			bind:this={field}
			bind:value={name}
			type="text"
			autocomplete="off"
			enterkeyhint="done"
			placeholder={S.placeholder}
			onkeydown={(e) => {
				if (e.key !== 'Escape') return;
				e.preventDefault();
				onclose();
			}}
		/>
		<button type="submit" class="add" aria-disabled={busy || name.trim() === ''}>{S.add}</button>
		<button type="button" class="close" aria-label={S.close} title={S.close} onclick={onclose}>
			<Icon name="close" size={18} />
		</button>
	</div>
</form>

<style>
	form {
		display: grid;
		flex: none;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-2);
		padding: var(--space-1) var(--space-4) var(--space-3);
	}
	label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.line {
		display: flex;
		gap: var(--space-2);
	}
	input,
	button {
		min-block-size: var(--size-tap);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
	}
	input {
		flex: 1 1 0;
		min-inline-size: 0;
		padding: 0 var(--space-3);
		/* 16 px at least, so that iOS does not zoom when the field takes the focus. */
		font-size: max(16px, var(--text-md));
	}
	.add {
		padding-inline: var(--space-4);
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.add[aria-disabled='true'] {
		opacity: 0.6;
	}
	.close {
		display: grid;
		place-items: center;
		inline-size: var(--size-tap);
		padding: 0;
	}
	:is(input, button):focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
