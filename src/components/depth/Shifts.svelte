<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A person's shifts (phase-5.md release 6), under their "Shifts" row: those they are on with their
	first and last day, a way to take them off one, and "Add a shift" which opens in place: the shift
	and the days. "New shift…" asks for a name and hours first, with the editor of working hours, and
	declares it as an edit of its own. It only draws lib/inspector/shift-rows.ts and sends its edits.
-->
<script lang="ts">
	import type { Component, ComponentProps } from 'svelte';
	import type { Edit } from '../../lib/inspector/edit';
	import {
		assignEdit,
		newShiftEdit,
		newWeek,
		removeEdit,
		type ShiftFacts,
		type ShiftItem,
	} from '../../lib/inspector/shift-rows';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { shiftStrings as T } from '../../lib/strings-resources';
	import { getInspector } from '../inspector/context';
	import DateInput from '../inspector/DateInput.svelte';
	import Icon from '../Icon.svelte';
	import type WorkingHoursEditor from '../inspector/WorkingHoursEditor.svelte';
	import Select from '../ui/Select.svelte';

	interface Props {
		facts: ShiftFacts;
		/** The editor of working hours, which the caller has loaded already. */
		Hours: Component<ComponentProps<typeof WorkingHoursEditor>>;
	}
	let { facts, Hours }: Props = $props();
	const { actions, showInText } = getInspector();
	const uid = $props.id();

	const NEW = 'new:';
	let adding = $state(false);
	let picked = $state('');
	let first = $state('');
	let last = $state('');
	let name = $state('');
	let week = $state.raw(newWeek());
	let wrong = $state(false);

	function close(): void {
		adding = false;
		picked = first = last = name = '';
		week = newWeek();
		wrong = false;
	}

	/** An edit is on its way: a second press of the button is not another one. */
	let busy = false;
	async function applied(e: Edit): Promise<boolean> {
		if (busy) return false;
		busy = true;
		try {
			return (await actions.edit(e)).status === 'applied';
		} finally {
			busy = false;
		}
	}

	async function add(): Promise<void> {
		const e = assignEdit(facts, picked, first, last);
		wrong = e === 'order';
		if (e !== 'order' && (await applied(e))) close();
	}

	async function create(): Promise<void> {
		const { edit, id } = newShiftEdit(facts, name, week.days);
		if (!(await applied(edit))) return;
		picked = id;
		name = '';
		week = newWeek();
	}

	const remove = async (i: ShiftItem): Promise<void> => {
		const e = removeEdit(facts, i);
		if (e) await actions.edit(e);
	};
</script>

<div class="shifts">
	{#if facts.textOnly}
		{@const at = facts.textOnly}
		<p class="note">{S.textOnly['macro-call']}</p>
		<button type="button" class="word" onclick={() => showInText(at)}>{S.showInText}</button>
	{:else}
		{#if facts.items.length > 0}
			<ul>
				{#each facts.items as i (i.key)}
					<li>
						<span class="name">{i.name}</span>
						<span class="dates">{i.dates}</span>
						{#if i.from !== null}<span class="from">{T.from(i.from)}</span>{/if}
						{#if i.remove}
							<button
								type="button"
								class="x"
								aria-label={T.remove(i.name, i.dates)}
								title={T.remove(i.name, i.dates)}
								onclick={() => void remove(i)}>×</button
							>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if !adding}
			<button type="button" class="word add" onclick={() => (adding = true)}>
				<Icon name="plus" size={16} stroke={2.2} />{T.add}
			</button>
		{:else}
			<div class="form" role="group" aria-label={T.add}>
				<label class="part">
					<span class="k">{T.shift}</span>
					<Select
						data-testid="shift-choice"
						value={picked}
						options={[
							{ value: '', label: T.choose },
							...facts.shifts.map((s) => ({ value: s.id, label: s.name })),
							{ value: NEW, label: T.newShift },
						]}
						onchange={(v) => {
							picked = v;
							return true;
						}}
					/>
				</label>
				{#if picked === NEW}
					<label class="part">
						<span class="k">{T.name}</span>
						<input class="text" type="text" bind:value={name} />
					</label>
					<Hours
						scope={{ kind: 'project' }}
						who={name}
						reading={week}
						draft={(day, ranges) =>
							(week = {
								...week,
								days: week.days.map((d) => (d.day === day ? { day, ranges } : d)),
							})}
					/>
				{:else}
					<div class="part">
						<label class="k" for="{uid}-first">{T.first}</label>
						<DateInput
							id="{uid}-first"
							name={T.first}
							value={first}
							dateOnly
							oncommit={async (v) => {
								first = v;
								return true;
							}}
						/>
					</div>
					<div class="part">
						<label class="k" for="{uid}-last">{T.last}</label>
						<DateInput
							id="{uid}-last"
							name={T.last}
							value={last}
							dateOnly
							oncommit={async (v) => {
								last = v;
								return true;
							}}
						/>
					</div>
					{#if wrong}<p class="note" role="alert">{T.order}</p>{/if}
				{/if}
				<div class="actions">
					{#if picked === NEW}
						<button
							type="button"
							class="button"
							disabled={name.trim() === ''}
							onclick={() => void create()}>{T.create}</button
						>
					{:else}
						<button
							type="button"
							class="button"
							disabled={picked === '' || first === '' || last === ''}
							onclick={() => void add()}>{T.put}</button
						>
					{/if}
					<button type="button" class="word" onclick={close}>{T.cancel}</button>
				</div>
			</div>
		{/if}
	{/if}
</div>

<style>
	.shifts {
		display: grid;
		gap: var(--space-2);
		justify-items: start;
		font-size: var(--text-sm);
	}
	ul {
		justify-self: stretch;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		column-gap: var(--space-2);
		padding-block: var(--space-1);
	}
	li + li {
		border-block-start: 1px solid var(--color-border);
	}
	.name {
		overflow-wrap: anywhere;
		font-weight: 600;
	}
	.dates,
	.from {
		grid-column: 1;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.x {
		grid-column: 2;
		grid-row: 1 / span 2;
		inline-size: var(--size-control);
		block-size: var(--size-control);
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: inherit;
		font: inherit;
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
	}
	.x:hover {
		background: var(--color-row-hover);
	}
	/* The form opens in place, set in from what is around it. */
	.form {
		display: grid;
		justify-self: stretch;
		gap: var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
	}
	.part {
		display: grid;
		gap: var(--space-1);
	}
	.k {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
	}
	.text {
		box-sizing: border-box;
		inline-size: 100%;
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: max(16px, var(--text-md));
	}
	.note {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-4);
	}
	.button {
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.button:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}
	.word {
		min-block-size: var(--size-control);
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.add {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	/* The hours of a day on one line, inside the form too. */
	.form :global(.range) {
		inline-size: 10rem;
	}
	.word:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.x:focus-visible,
	.text:focus-visible,
	.button:focus-visible,
	.word:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
