<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The title or the text of an issue, being written in place of its button (IssueRow). Save or Enter sends it (in
	the text Enter is a new line, and Ctrl or Command with Enter sends); Cancel or Escape leaves it. It
	closes when GitHub took it, so what was typed is never lost to a refusal or a lost connection.
-->
<script lang="ts">
	import { issueStrings as S } from '../../lib/strings-issues';

	interface Props {
		field: 'title' | 'text';
		value: string;
		/** The id of the text that says why nothing can be saved now. */
		blocked: string | undefined;
		/** True when it is saved. */
		save: (text: string) => Promise<boolean>;
		close: () => void;
	}
	let { field, value, blocked, save, close }: Props = $props();
	const uid = $props.id();
	// svelte-ignore state_referenced_locally
	let text = $state(value);
	let busy = $state(false);
	let el: HTMLInputElement | HTMLTextAreaElement | undefined = $state();
	const empty = $derived(text.trim() === '');

	async function submit(e?: Event): Promise<void> {
		e?.preventDefault();
		if (busy || blocked || empty) return el?.focus();
		if (text.trim() === value.trim()) return close();
		busy = true;
		const saved = await save(text.trim());
		busy = false;
		if (saved) close();
		else el?.focus({ preventScroll: true });
	}
	function keydown(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
		} else if (e.key === 'Enter' && field === 'text' && (e.ctrlKey || e.metaKey)) void submit(e);
	}
	const start = (node: HTMLElement): void => node.focus();
</script>

<form onsubmit={submit}>
	<label for="{uid}-field">{field === 'title' ? S.title : S.text}</label>
	{#if field === 'title'}
		<input
			id="{uid}-field"
			bind:this={el}
			bind:value={text}
			type="text"
			maxlength="256"
			autocomplete="off"
			enterkeyhint="done"
			aria-describedby={blocked}
			onkeydown={keydown}
			{@attach start}
		/>
	{:else}
		<textarea
			id="{uid}-field"
			bind:this={el}
			bind:value={text}
			rows="4"
			aria-describedby={blocked}
			onkeydown={keydown}
			{@attach start}></textarea>
	{/if}
	<div class="buttons">
		<button type="submit" class="save" aria-disabled={busy || blocked !== undefined || empty}
			>{S.save}</button
		>
		<button type="button" onclick={close}>{S.cancel}</button>
	</div>
</form>

<style>
	form {
		display: grid;
		gap: var(--space-2);
	}
	label {
		font-size: var(--text-sm);
		font-weight: 600;
	}
	input,
	textarea,
	button {
		box-sizing: border-box;
		min-block-size: var(--size-control);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
	}
	input,
	textarea {
		inline-size: 100%;
		padding: var(--space-2) var(--space-3);
		resize: vertical;
	}
	.buttons {
		display: flex;
		gap: var(--space-3);
	}
	button {
		padding-inline: var(--space-4);
		font-weight: 600;
		cursor: pointer;
	}
	.save {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button[aria-disabled='true'] {
		opacity: 0.55;
		cursor: not-allowed;
	}
	:is(input, textarea, button):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		input,
		button {
			min-block-size: var(--size-tap);
		}
		/* iOS zooms the page into a field with smaller text. */
		input,
		textarea {
			font-size: max(16px, var(--text-md));
		}
	}
</style>
