<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The form that makes an issue a task of the plan, in place under the issue (phase-5.md 5.2, section 6).
	It asks for what only a person knows: the size, the group, who does it and from when. The title is the
	name; it is asked only when the plan's text cannot hold it. One edit writes the task with its link, so
	one Undo takes it back. Remembering whose login it is goes before it, as an edit of its own.
	Escape or Cancel leaves it.
-->
<script lang="ts">
	import { runIntent } from '../../lib/calendar/run';
	import { assignable } from '../../lib/inspector/task';
	import { logins, LOGIN } from '../../lib/issues/links';
	import {
		already,
		days,
		mayStart,
		nameFits,
		places,
		SIZE_UNITS,
		sizeOf,
		taskEdit,
		tooSmall,
		type SizeUnit,
	} from '../../lib/issues/to-task';
	import type { Issue } from '../../lib/issues/types';
	import type { AppState } from '../../lib/state/app.svelte';
	import { browserStorage } from '../../lib/state/storage';
	import { issueStrings } from '../../lib/strings-issues';
	import type { SymbolIndex } from '../../lib/tjp/index';
	import { writeAddPlace } from '../../lib/work/prefs';
	import Select from '../ui/Select.svelte';
	import type { AddForm } from './add-form.svelte';

	interface Props {
		app: AppState;
		index: SymbolIndex;
		issue: Issue;
		/** The plan's preference key. */
		plan: string;
		form: AddForm;
		close: () => void;
	}
	let { app, index, issue, plan, form, close }: Props = $props();
	const S = issueStrings.plan;
	const uid = $props.id();
	const storage = browserStorage();

	const groups = $derived(places(index));
	const people = $derived(assignable(index));
	const parent = $derived(groups.some((g) => g.id === form.parent) ? form.parent : '');
	const person = $derived(people.some((p) => p.id === form.person) ? form.person : '');
	const given = $derived(already(index, parent || null));
	let sending = $state(false);
	const busy = $derived(sending || form.added !== null);

	const project = $derived(app.run?.lastGood?.result.project ?? null);
	const span = $derived(project ? days(project) : null);
	const day = $derived(span?.today ?? null);
	const dated = $derived(day !== null && mayStart(index, parent || null, day));
	const from = $derived(form.from ?? day ?? '');
	const inside = $derived(
		!dated || from === '' || (from >= (span?.first ?? '') && from < (span?.last ?? '9')),
	);

	const sizeProblem = $derived(
		sizeOf(form) === null
			? S.sizeHint
			: project && tooSmall(form, project)
				? S.sizeSmall(project.timingResolutionMin)
				: null,
	);
	const named = $derived(!form.askName || (form.name.trim() !== '' && nameFits(form.name.trim())));
	/** The assignee nobody in the plan is matched to, for a person who has no login yet. */
	const unknown = $derived.by(() => {
		if (person === '') return null;
		const by = logins(index);
		const known = new Set([...by.values()].map((l) => l.toLowerCase()));
		if (by.has(person)) return null;
		// With two of them it could be either.
		const free = issue.assignees.filter((a) => !known.has(a.login.toLowerCase()));
		return free.length === 1 ? free[0]!.login : null;
	});
	const personName = $derived(people.find((p) => p.id === person)?.name ?? person);
	/** Who is on the task by its group, besides the one chosen. */
	const also = $derived(given.filter((g) => g.id !== person));
	const names = new Intl.ListFormat('en', { type: 'conjunction' });

	let sizeField: HTMLInputElement | undefined = $state();
	let nameField: HTMLInputElement | undefined = $state();
	let fromField: HTMLInputElement | undefined = $state();
	const ask = (m: string): boolean => globalThis.confirm(m);

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const edits = app.edits;
		if (busy || !edits) return;
		form.tried = true;
		if (!named) return nameField?.focus();
		if (sizeProblem !== null) return sizeField?.focus();
		if (!inside) return fromField?.focus();
		const edit = taskEdit(index, issue, {
			name: form.name,
			size: form.size,
			unit: form.unit,
			parent: parent || null,
			person: person || null,
			from: dated && from !== '' ? from : null,
		});
		if (!edit) return;
		sending = true;
		try {
			// First, so that the Undo of the message is the task's.
			if (unknown !== null && form.remember === unknown) {
				await runIntent(
					edits,
					{
						type: 'setCustomAttr',
						kind: 'resource',
						id: person,
						attr: LOGIN.id,
						value: { type: 'text', text: unknown },
						declare: LOGIN,
					},
					{ text: S.remembered(personName, unknown), approx: false },
					ask,
				);
			}
			const o = await runIntent(edits, edit.intent, edit.label, ask);
			// A refusal is said by the dispatcher; what was typed stays.
			if (o.status !== 'applied') return;
			writeAddPlace(storage, plan, { place: parent, unit: form.unit });
			form.added = o.version;
		} finally {
			sending = false;
		}
	}
	function keydown(e: KeyboardEvent): void {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		close();
	}
	const start = (node: HTMLInputElement): void => {
		if (form.focused) return;
		form.focused = true;
		node.focus({ preventScroll: true });
		node.select();
		node.form?.scrollIntoView({ block: 'nearest' });
	};
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape leaves the form) -->
<form onsubmit={submit} onkeydown={keydown} aria-label={S.add} data-testid="add-to-plan" novalidate>
	{#if form.askName}
		<label for="{uid}-name">{S.name}</label>
		<input
			id="{uid}-name"
			bind:this={nameField}
			bind:value={form.name}
			type="text"
			autocomplete="off"
			aria-invalid={!named}
			aria-describedby="{uid}-name-note"
		/>
		<p class="note" id="{uid}-name-note">{S.nameHint}</p>
	{/if}
	<label for="{uid}-size">{S.size}</label>
	<div class="size">
		<input
			id="{uid}-size"
			bind:this={sizeField}
			bind:value={form.size}
			type="text"
			inputmode="decimal"
			autocomplete="off"
			enterkeyhint="done"
			aria-invalid={form.tried && sizeProblem !== null}
			aria-describedby={form.tried && sizeProblem !== null
				? `${uid}-size-note`
				: person === '' && given.length === 0
					? `${uid}-nobody`
					: undefined}
			{@attach start}
		/>
		<Select
			size="sm"
			value={form.unit}
			aria-label={S.unit}
			options={SIZE_UNITS.map((u) => ({ value: u, label: S.units[u] }))}
			onchange={(u) => void (form.unit = u as SizeUnit)}
		/>
	</div>
	{#if form.tried && sizeProblem !== null}
		<p class="note" role="alert" id="{uid}-size-note">{sizeProblem}</p>
	{/if}
	{#if people.length > 0}
		<label for="{uid}-person">{S.person}</label>
		<Select
			size="sm"
			id="{uid}-person"
			value={person}
			options={[
				{ value: '', label: S.nobody },
				...people.map((p) => ({ value: p.id, label: p.name })),
			]}
			onchange={(p) => {
				form.person = p;
				form.remember = null;
			}}
		/>
	{/if}
	{#if also.length > 0}
		<p class="note">
			{S.already(
				names.format(also.map((g) => g.name)),
				also[0]!.group,
				person !== '',
				also.length > 1,
			)}
		</p>
	{:else if person === ''}<p class="note" id="{uid}-nobody">{S.nobodyHint}</p>{/if}
	{#if unknown !== null}
		<label class="check"
			><input
				type="checkbox"
				checked={form.remember === unknown}
				onchange={(e) => (form.remember = e.currentTarget.checked ? unknown : null)}
			/>{S.remember(unknown, personName)}</label
		>
	{/if}
	{#if groups.length > 0}
		<label for="{uid}-where">{S.where}</label>
		<Select
			size="sm"
			id="{uid}-where"
			value={parent}
			options={[
				{ value: '', label: S.top },
				...groups.map((g) => ({ value: g.id, label: `${'– '.repeat(g.level)}${g.name}` })),
			]}
			onchange={(g) => void (form.parent = g)}
		/>
	{/if}
	{#if dated}
		<label for="{uid}-from">{S.from}</label>
		<input
			id="{uid}-from"
			bind:this={fromField}
			type="date"
			value={from}
			min={span?.first}
			max={span?.last}
			aria-invalid={!inside}
			aria-describedby={from === '' || !inside ? `${uid}-from-note` : undefined}
			oninput={(e) => (form.from = e.currentTarget.value)}
		/>
		{#if !inside}<p class="note" role="alert" id="{uid}-from-note">{S.fromRange}</p>
		{:else if from === ''}<p class="note" id="{uid}-from-note">{S.fromHint}</p>{/if}
	{/if}
	<div class="buttons">
		<button type="submit" class="save" aria-disabled={busy ? 'true' : undefined}>{S.save}</button>
		<button type="button" onclick={close}>{issueStrings.cancel}</button>
	</div>
</form>

<style>
	form {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--space-3);
		max-inline-size: 26rem;
		padding: var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	label {
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.size {
		display: grid;
		grid-template-columns: minmax(4rem, 1fr) minmax(6rem, 1.4fr);
		gap: var(--space-3);
	}
	input:not([type='checkbox']),
	button {
		box-sizing: border-box;
		min-inline-size: 0;
		min-block-size: var(--size-control);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
	}
	input:not([type='checkbox']) {
		inline-size: 100%;
		padding: 0 var(--space-3);
	}
	input[aria-invalid='true'] {
		border-color: var(--color-diagnostic-error);
	}
	.note {
		grid-column: 2;
		margin: calc(-1 * var(--space-2)) 0 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.check {
		display: flex;
		grid-column: 2;
		align-items: center;
		gap: var(--space-3);
		font-weight: 400;
		cursor: pointer;
	}
	.check input {
		flex: none;
		inline-size: 1.125rem;
		block-size: 1.125rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.buttons {
		display: flex;
		grid-column: 2;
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
	:is(input, button):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 1px;
	}
	/* A card of the board is narrow: the names stand over their fields. */
	:global(.columns) form {
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-2);
		padding: var(--space-3);
	}
	:global(.columns) :is(.note, .check, .buttons) {
		grid-column: 1;
		margin-block-start: 0;
	}
	@media (pointer: coarse) {
		input:not([type='checkbox']),
		button,
		.check {
			min-block-size: var(--size-tap);
		}
		/* iOS zooms the page into a field with smaller text. */
		input:not([type='checkbox']) {
			font-size: max(16px, var(--text-md));
		}
	}
</style>
