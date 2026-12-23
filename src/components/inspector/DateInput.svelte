<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A date of a task (phase-4.md 39; user, 2026-12-22): the browser's own date field, whose picker opens
	with a press anywhere on it, and beside it, once there is a date, the time of day, which
	TaskJuggler allows and most dates do without. The cross removes the date.

	A day taken from the picker is written at once (after a moment, since an iPhone's picker reports every
	day it passes); one that is typed, on Enter or on leaving the field, as in the other fields
	(CommitInput.svelte). Escape puts the plan's value back. A half-typed date is not a removal.
	A date that the two fields cannot say is edited as text.
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { dateParts, writtenDate, type DateParts } from '../../lib/inspector/date-input';
	import { detailStrings as D } from '../../lib/strings-details';
	import Icon from '../Icon.svelte';
	import CommitInput from './CommitInput.svelte';

	interface Props {
		id: string;
		/** The field's name, for the time and the cross. */
		name: string;
		value: string;
		oncommit: (text: string) => Promise<boolean>;
		disabled?: boolean;
		/** The plan needs this date (the project's frame): there is no cross, and the time is beside it. */
		required?: boolean;
		/** A day without a time of day. */
		dateOnly?: boolean;
		describedby?: string | undefined;
	}
	let {
		id,
		name,
		value,
		oncommit,
		disabled = false,
		required = false,
		dateOnly = false,
		describedby,
	}: Props = $props();

	/** How long after the picker's last day it is written. */
	const PICKED_MS = 600;

	const plan = $derived(dateParts(value));
	/** What the fields show while it is not in the plan (yet). */
	let draft = $state<DateParts | null>(null);
	const shown = $derived(draft ?? plan ?? { date: '', time: '' });
	let dateEl: HTMLInputElement | undefined = $state();
	let typed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(timer));

	$effect(() => {
		void value;
		untrack(() => (draft = null));
	});

	async function write(): Promise<void> {
		clearTimeout(timer);
		typed = false;
		if (!draft) return;
		if (required && draft.date === '') {
			draft = null;
			return;
		}
		const text = writtenDate(draft);
		const same = plan !== null && text === writtenDate(plan);
		if (same || !(await oncommit(text))) draft = null;
	}
	function input(e: Event & { currentTarget: HTMLInputElement }, part: keyof DateParts): void {
		clearTimeout(timer);
		// Half typed: the browser says '' for it, which is not "no date".
		if (e.currentTarget.validity.badInput) return;
		draft = { ...shown, [part]: e.currentTarget.value };
		if (!typed) timer = setTimeout(() => void write(), PICKED_MS);
	}
	function leave(e: Event & { currentTarget: HTMLInputElement }, part: keyof DateParts): void {
		if (e.currentTarget.validity.badInput) reset(e.currentTarget, part);
		else void write();
	}
	function reset(el: HTMLInputElement, part: keyof DateParts): void {
		clearTimeout(timer);
		draft = null;
		typed = false;
		el.value = plan?.[part] ?? '';
	}
	function key(
		e: KeyboardEvent & { currentTarget: HTMLInputElement },
		part: keyof DateParts,
	): void {
		if (e.key === 'Enter') {
			e.preventDefault();
			leave(e, part);
		} else if (e.key === 'Escape' && (draft || e.currentTarget.validity.badInput)) {
			e.preventDefault();
			reset(e.currentTarget, part);
		} else if (e.key !== 'Tab' && e.key !== 'Shift') typed = true;
	}
	/** A press anywhere on the field opens the picker, not only one on its small icon. */
	function pick(e: MouseEvent & { currentTarget: HTMLInputElement }): void {
		try {
			e.currentTarget.showPicker();
		} catch {
			// No picker here, or it is open already: the field works as the browser has it.
		}
	}
	function clear(): void {
		draft = { date: '', time: '' };
		void write();
		dateEl?.focus();
	}
</script>

{#if plan === null}
	<CommitInput {id} {value} {disabled} {describedby} mono {oncommit} />
{:else}
	<div class="when" data-required={required ? '' : undefined}>
		<input
			{id}
			bind:this={dateEl}
			type="date"
			{disabled}
			aria-describedby={describedby}
			value={shown.date}
			oninput={(e) => input(e, 'date')}
			onblur={(e) => leave(e, 'date')}
			onkeydown={(e) => key(e, 'date')}
			onclick={pick}
		/>
		{#if shown.date !== '' && !disabled && !dateOnly}
			{#if !required}
				<button
					type="button"
					aria-label={D.clearDate(name)}
					title={D.clearDate(name)}
					onclick={clear}
				>
					<Icon name="close" size={16} />
				</button>
			{/if}
			<input
				class="time"
				type="time"
				aria-label={D.time(name)}
				value={shown.time}
				oninput={(e) => input(e, 'time')}
				onblur={(e) => leave(e, 'time')}
				onkeydown={(e) => key(e, 'time')}
				onclick={pick}
			/>
		{/if}
	</div>
{/if}

<style>
	.when {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	input {
		/* iOS centres the text and sizes the field by its content without these. */
		appearance: none;
		box-sizing: border-box;
		inline-size: 100%;
		min-inline-size: 0;
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		/* 16 px at least, so that iOS does not zoom when a field takes the focus. */
		font: inherit;
		font-size: max(16px, var(--text-md));
		text-align: start;
	}
	input::-webkit-date-and-time-value {
		text-align: start;
	}
	button {
		display: grid;
		place-items: center;
		inline-size: var(--size-control);
		min-block-size: var(--size-control);
		padding: 0;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	:is(input, button):focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	/* The side panel is narrow, and a mouse's fields need no 16 px. */
	@media (pointer: fine) {
		:global([data-beside]) input {
			padding-inline: var(--space-2);
			font-size: var(--text-sm);
		}
		:global([data-beside]) .when {
			grid-template-columns: minmax(0, 1fr) 2rem;
			gap: var(--space-1);
		}
		:global([data-beside]) button {
			inline-size: 2rem;
		}
	}
	.when[data-required],
	:global([data-beside]) .when[data-required] {
		grid-template-columns: minmax(0, 1fr) minmax(0, 0.7fr);
	}
	/* No date yet: no cross and no time beside it. */
	.when > input:only-child {
		grid-column: 1 / -1;
	}
	input:disabled {
		background: var(--color-surface-sunken);
		color: var(--color-text-muted);
	}
</style>
