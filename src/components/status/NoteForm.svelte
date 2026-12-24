<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The fields of a status note: the level (the same choice as on the update page), one field for the
	words, which grows with them, and the button. The first line is the headline, the rest the details.
	Ctrl or Cmd and Enter sends. A new note and a changed one use the same form. A new note needs words or
	a level that was picked for it, so that a second press on "Add" writes nothing.
-->
<script lang="ts">
	import { statusStrings as S } from '../../lib/strings-status';
	import type { Level } from '../../lib/status/levels';
	import type { Words } from './drafts.svelte';
	import LevelShape from './LevelShape.svelte';

	interface Props {
		/** What was typed and picked; whoever sends it clears it. */
		words: Words;
		/** Lowest first; null when nobody knows them: no choice is offered. */
		levels: readonly Level[] | null;
		/** The level it starts from. */
		start: string | null;
		/** The words it starts with. */
		initial?: string;
		/** What the button says. */
		action: string;
		/** A change, which can be left as it was. */
		oncancel?: (() => void) | undefined;
		/** Puts the words into the field and the focus at their end. */
		focus?: boolean;
		onsend: (text: string, level: string | null) => Promise<void>;
	}
	let {
		words,
		levels,
		start,
		initial = '',
		action,
		oncancel,
		focus = false,
		onsend,
	}: Props = $props();
	const uid = $props.id();

	const text = $derived(words.typed ?? initial);
	/** Until one is picked, the level it starts from, which a newer result may change. */
	const level = $derived(levels ? (words.picked ?? start ?? levels[0]?.id ?? null) : null);
	const empty = $derived(text.trim() === '' && (oncancel ? level : words.picked) === null);
	let busy = $state(false);

	async function send(): Promise<void> {
		if (busy || empty) return;
		busy = true;
		await onsend(text, level);
		busy = false;
	}

	/** As high as its words. */
	function grow(el: HTMLTextAreaElement): void {
		void text;
		el.style.blockSize = 'auto';
		el.style.blockSize = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
	}
	function first(el: HTMLTextAreaElement): void {
		if (!focus) return;
		el.focus();
		el.setSelectionRange(el.value.length, el.value.length);
		// Its button too.
		el.parentElement?.scrollIntoView({ block: 'nearest' });
	}
</script>

<div class="form">
	{#if levels}
		<fieldset>
			<legend class="sr-only">{S.levelLabel}</legend>
			{#each levels as l (l.id)}
				<label>
					<input
						type="radio"
						name="{uid}-level"
						value={l.id}
						checked={level === l.id}
						onclick={() => (words.picked = l.id)}
					/>
					<LevelShape level={l} />
					{l.name}
				</label>
			{/each}
		</fieldset>
	{/if}
	<textarea
		rows="1"
		aria-label={S.note}
		placeholder={S.note}
		value={text}
		{@attach grow}
		{@attach first}
		oninput={(e) => (words.typed = e.currentTarget.value)}
		onkeydown={(e) => {
			if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
				e.preventDefault();
				void send();
			} else if (e.key === 'Escape' && oncancel) {
				// The sheet or panel around it stays.
				e.preventDefault();
				e.stopPropagation();
				oncancel();
			}
		}}></textarea>
	<div class="acts">
		<button type="button" class="primary" disabled={busy || empty} onclick={() => void send()}
			>{action}</button
		>
		{#if oncancel}<button type="button" class="quiet" onclick={oncancel}>{S.cancel}</button>{/if}
	</div>
</div>

<style>
	.form {
		display: grid;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	fieldset {
		display: flex;
		flex-wrap: wrap;
		column-gap: var(--space-4);
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	label {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		min-block-size: var(--size-control);
		white-space: nowrap;
		cursor: pointer;
	}
	input {
		inline-size: 1rem;
		block-size: 1rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	textarea {
		box-sizing: border-box;
		inline-size: 100%;
		min-block-size: var(--size-control);
		max-block-size: 40vh;
		padding: calc((var(--size-control) - 1.5em) / 2 - 1px) var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		line-height: 1.5;
		resize: none;
	}
	.acts {
		display: flex;
		align-items: center;
		gap: var(--space-4);
	}
	button {
		min-block-size: var(--size-control);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.primary {
		min-inline-size: 5rem;
		padding-inline: var(--space-4);
		border: 1px solid var(--color-accent);
		border-radius: var(--radius-md);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	.primary:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.quiet {
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
	}
	button:focus-visible,
	input:focus-visible,
	textarea:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		/* iOS zooms the page into a smaller field. */
		textarea {
			font-size: 1rem;
		}
	}
</style>
