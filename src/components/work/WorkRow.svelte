<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One task of the Work view (phase-5.md section 6): a line in My work (name, then what it asks and
	when), a card on the board (WorkCard). Opened, it shows its group, dates and people, what can be done with
	it, and its progress.
-->
<script lang="ts">
	import { loadStatus } from '../status/status-load';
	import { workStrings as S } from '../../lib/strings-work';
	import { progressStrings } from '../../lib/strings';
	import { expectedBeside } from '../../lib/tracking/expected';
	import type { WorkItem } from '../../lib/work/types';
	import LazyMount from '../app/LazyMount.svelte';
	import Stepper from '../inspector/Stepper.svelte';
	import Avatar from './Avatar.svelte';
	import MoveButtons from './MoveButtons.svelte';
	import type { CardHandle } from './types';
	import WorkCard from './WorkCard.svelte';
	import { progressKey, type WorkState } from './work-state.svelte';

	interface Props extends CardHandle {
		w: WorkState;
		item: WorkItem;
		readOnly: boolean;
		/** Opens the task's details; undefined while they are on screen beside the view. */
		ondetails: (() => void) | undefined;
	}
	let { w, item, readOnly, ondetails, ...handle }: Props = $props();
	const uid = $props.id();
	const card = $derived(handle.card);
	const journal = $derived(w.result?.journal);

	const people = $derived(item.people.map((id) => w.personOf(id)));
	/** The day the row is about: when it starts, or when it is due. */
	const when = $derived.by(() => {
		if (item.column === 'done') return '';
		const at = item.late === 'overdue' || item.column === 'doing' ? item.end : item.start;
		if (at === null) return S.unscheduled;
		const day = w.day(at, at === item.end && !item.milestone);
		if (item.late !== null || item.milestone) return day;
		return item.column === 'doing' ? S.due(day) : S.from(day);
	});
	const dates = $derived.by(() => {
		if (item.start === null || item.end === null) return S.unscheduled;
		const from = w.day(item.start);
		const to = w.day(item.end, !item.milestone);
		return from === to ? from : `${from} – ${to}`;
	});
	const lateText = $derived.by(() => {
		if (item.late === null) return null;
		const at = item.late === 'overdue' ? item.end : item.start;
		const full = S.lateFull[item.late](w.day(at ?? 0, item.late === 'overdue' && !item.milestone));
		return item.recorded === null ? `${full} ${S.noProgress}` : full;
	});

	const expected = $derived(expectedBeside(item.recorded, item.expected));

	// The presses of a burst send the value each reaches; the dispatcher makes them one edit.
	const key = $derived(progressKey(item.task));
	let last: Promise<boolean> = Promise.resolve(false);
	function press(total: number, base: number): void {
		last = w.record(item.task, base + total, key);
	}
	async function end(): Promise<boolean> {
		w.flush(key);
		return last;
	}
	// The details show the app's selected task, and another view may have selected one since.
	function details(open: () => void): void {
		w.select(item.task);
		open();
	}
	async function type(text: string): Promise<boolean> {
		const n = Number(text.trim());
		return text.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 100
			? w.record(item.task, n)
			: false;
	}
</script>

<WorkCard
	{...handle}
	id={item.task}
	key="task:{item.task}"
	column={item.column}
	name={item.name}
	path={item.path.join(' › ')}
	open={w.open === item.task}
	movable={!readOnly}
	label={S.actionsFor(item.name)}
	onpress={() => w.press(item.task)}
>
	{#snippet lead()}{#if item.milestone}<span class="diamond" aria-hidden="true"
			></span>{/if}{/snippet}
	{#snippet meta()}
		{#if journal?.alerts[item.task]}
			<LazyMount when load={loadStatus} props={{ kind: 'mark', journal, task: item.task }} />
		{/if}
		{#if item.recorded !== null && expected !== null && item.column !== 'done'}
			<span class="apart">{progressStrings.beside(item.recorded, expected)}</span>
		{:else if item.column === 'doing' && item.recorded !== null}
			<span>{S.percent(item.recorded)}</span>
		{/if}
		{#if item.late}<span class="late">{S.late[item.late]}</span>{/if}
		{#if when}<span class:late={item.late !== null}>{when}</span>{/if}
		{#if card && people.length > 0}
			<span class="who">
				{#each people.slice(0, 3) as p (p.id)}<Avatar person={p} />{/each}
				{#if people.length > 3}<span aria-hidden="true">+{people.length - 3}</span>{/if}
				<span class="sr-only">{people.map((p) => p.name).join(', ')}</span>
			</span>
		{/if}
	{/snippet}
	{#snippet more()}
		{#if !card}
			<p class="facts">
				{#if item.path.length > 0}<span class="path">{item.path.join(' › ')}</span>{/if}
				<span>{dates}</span>
			</p>
			<p class="people">
				{#each people as p (p.id)}<span class="person"><Avatar person={p} />{p.name}</span
					>{:else}{S.nobody}{/each}
			</p>
		{/if}
		{#if lateText}<p class="late">{lateText}</p>{/if}
		{#if !readOnly}
			<MoveButtons
				column={item.column}
				twoSteps={item.milestone}
				onmove={(to) => void w.move(item, to)}
			/>
			{#if !item.milestone}
				<div class="progress">
					<label for="{uid}-progress">{S.progress}</label>
					<Stepper
						id="{uid}-progress"
						text={String(item.recorded ?? 0)}
						value={item.recorded ?? 0}
						format={String}
						min={0}
						max={100}
						step={5}
						what={S.progress}
						describedby="{uid}-note"
						onpress={press}
						onend={end}
						oncommit={type}
					/>
				</div>
				<p class="note" id="{uid}-note">
					{#if expected !== null}<strong>{progressStrings.expected(expected)}</strong>{/if}
					{S.recorded}
				</p>
			{/if}
		{/if}
		<LazyMount
			when
			load={loadStatus}
			props={{ kind: 'row', app: w.app, task: item.task, place: 'card' }}
		/>
		<div class="links">
			{#if !readOnly && !item.milestone}
				<button
					type="button"
					class="link"
					aria-expanded={w.recording}
					data-testid="record-open"
					onclick={() => (w.recording = !w.recording)}>{S.record}</button
				>
			{/if}
			{#if ondetails}
				<button type="button" class="link" onclick={() => details(ondetails)}>{S.details}</button>
			{/if}
		</div>
		{#if w.recording && !readOnly}
			<LazyMount
				when
				id="{w.person?.id}:{item.task}"
				load={() => import('../tracking/RecordWork.svelte')}
				props={{ app: w.app, task: item.task, person: card ? null : (w.person?.id ?? null) }}
			/>
		{/if}
	{/snippet}
</WorkCard>

<style>
	.diamond {
		display: inline-block;
		inline-size: 8px;
		block-size: 8px;
		margin-inline-end: 8px;
		background: currentColor;
		transform: rotate(45deg);
	}
	.late {
		color: var(--color-ruby-ink);
		font-weight: 600;
	}
	.path {
		min-inline-size: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	p {
		margin: 0;
		font-size: var(--text-sm);
	}
	.facts {
		display: grid;
		gap: 2px;
	}
	.people {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-4);
	}
	.person {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	.progress {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
	}
	/* A column can be narrow: room for "100" between the two buttons. */
	.progress :global(.input) {
		padding-inline: var(--space-1);
		text-align: center;
	}
	.progress label {
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.note {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.note strong {
		display: block;
		color: var(--color-text);
		font-weight: 600;
	}
	.apart {
		color: var(--color-text);
		font-weight: 600;
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-6);
		/* The buttons' height is room enough. */
		margin-block: calc(-1 * var(--space-2));
	}
	.link {
		justify-self: start;
		min-block-size: var(--size-tap);
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.who {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		margin-inline-start: auto;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
