<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A new issue, in place (phase-5.md section 6): one line that becomes a field, as a new task does on the
	Plan tab. Enter or Add sends it, and the field is ready for the next one, for the same person.
	Escape or the cross ends it.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { issueStrings } from '../../lib/strings-issues';
	import Icon from '../Icon.svelte';
	import Select from '../ui/Select.svelte';
	import type { IssuesState } from './issues-state.svelte';

	interface Props {
		s: IssuesState;
		/** The id of the text that says why nothing can be added now. */
		blocked: string | undefined;
	}
	let { s, blocked }: Props = $props();
	const S = issueStrings.new;
	const uid = $props.id();
	let open = $state(false);
	let title = $state('');
	let who = $state('');
	let busy = $state(false);
	let field: HTMLInputElement | undefined = $state();
	let button: HTMLButtonElement | undefined = $state();

	async function show(): Promise<void> {
		if (blocked) return;
		open = true;
		await tick();
		field?.focus();
	}
	async function close(): Promise<void> {
		open = false;
		await tick();
		button?.focus();
	}
	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const typed = title.trim();
		if (busy || blocked || typed === '') return field?.focus();
		busy = true;
		try {
			if (await s.create({ title: typed, ...(who === '' ? {} : { assignees: [who] }) })) title = '';
		} finally {
			busy = false;
			field?.focus({ preventScroll: true });
		}
	}
</script>

{#if open}
	<form onsubmit={submit} data-testid="new-issue">
		<div class="line">
			<input
				bind:this={field}
				bind:value={title}
				type="text"
				maxlength="256"
				autocomplete="off"
				enterkeyhint="done"
				aria-label={S.title}
				placeholder={S.title}
				aria-describedby={blocked ?? (s.repo?.public ? `${uid}-public` : undefined)}
				onkeydown={(e) => {
					if (e.key !== 'Escape') return;
					e.preventDefault();
					void close();
				}}
			/>
			<button
				type="submit"
				class="add"
				aria-disabled={busy || blocked !== undefined || title.trim() === ''}>{S.add}</button
			>
			<button type="button" class="close" aria-label={S.close} title={S.close} onclick={close}>
				<Icon name="close" size={18} />
			</button>
		</div>
		{#if s.choices.length > 0}
			<label class="who">
				<span>{S.assign}</span>
				<Select
					size="sm"
					value={who}
					options={[
						{ value: '', label: S.nobody },
						...s.choices.map((l) => ({
							value: l,
							label: l === s.me ? issueStrings.me(l) : l,
						})),
					]}
					onchange={(v) => void (who = v)}
				/>
			</label>
		{/if}
		{#if s.repo?.public}<p id="{uid}-public">{S.public}</p>{/if}
	</form>
{:else}
	<button
		type="button"
		class="start"
		data-app-key="add"
		bind:this={button}
		aria-disabled={blocked ? 'true' : undefined}
		aria-describedby={blocked}
		onclick={show}><Icon name="plus" size={18} />{S.open}</button
	>
{/if}

<style>
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-3);
		padding: var(--space-3) var(--space-4);
		border-block-end: 1px solid var(--color-gantt-border);
	}
	.line {
		display: flex;
		gap: var(--space-2);
	}
	input,
	button {
		box-sizing: border-box;
		min-block-size: var(--size-control);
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
	}
	.add {
		flex: none;
		padding-inline: var(--space-4);
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-weight: 600;
		cursor: pointer;
	}
	.close {
		flex: none;
		display: grid;
		place-items: center;
		inline-size: var(--size-control);
		padding: 0;
		cursor: pointer;
	}
	.who {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--space-3);
		max-inline-size: 20rem;
		font-size: var(--text-sm);
	}
	p {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.start {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		inline-size: 100%;
		min-block-size: 48px;
		padding-inline: var(--space-4);
		border: 0;
		border-block-end: 1px solid var(--color-gantt-border);
		border-radius: 0;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
		text-align: start;
		cursor: pointer;
	}
	.start:hover {
		background: var(--color-row-hover);
	}
	button[aria-disabled='true'] {
		opacity: 0.55;
		cursor: not-allowed;
	}
	:is(input, button):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 1px;
	}
	.start:focus-visible {
		outline-offset: -3px;
	}
	/* In the first column of the board it stands over the cards, with their edges. */
	:global(.columns) .start {
		min-block-size: var(--size-control);
		margin-block-end: var(--space-3);
		padding-inline: var(--space-3);
		border: 1px dashed var(--color-border-strong);
		border-radius: var(--radius-md);
	}
	:global(.columns) form {
		margin-block-end: var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	:global(.columns) .line {
		flex-wrap: wrap;
	}
	:global(.columns) input {
		flex: 1 1 100%;
	}
	:global(.columns) .add {
		flex: 1 1 0;
	}
	@media (pointer: coarse) {
		input,
		button,
		:global(.columns) .start {
			min-block-size: var(--size-tap);
		}
		.close {
			inline-size: var(--size-tap);
		}
		/* iOS zooms the page into a field with smaller text. */
		input {
			font-size: max(16px, var(--text-md));
		}
	}
</style>
