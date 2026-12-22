<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One task of the Work view (phase-5.md section 6): a line in My work (name, then what it asks and
	when), a card on the board. A press opens it in place, right under the finger: its group, dates and people,
	what can be done with it, and its progress. The header is a `div` with the button role: a
	press on it can also become a drag.
-->
<script lang="ts">
	import { workStrings as S } from '../../lib/strings-work';
	import { COLUMNS, type BoardColumn, type WorkItem } from '../../lib/work/types';
	import Stepper from '../inspector/Stepper.svelte';
	import Avatar from './Avatar.svelte';
	import { progressKey, type WorkState } from './work-state.svelte';

	interface Props {
		w: WorkState;
		item: WorkItem;
		/** A card of the board: the group and the people show. */
		card?: boolean;
		/** The card is in hand: its place stays, faint. */
		held?: boolean;
		/** A press on the header that may become a drag; undefined where cards do not move. */
		onpick?: ((e: PointerEvent, card: HTMLElement) => void) | undefined;
		readOnly: boolean;
		/** This row is its list's tab stop. */
		stop: boolean;
		onfocus: () => void;
		/** Opens the task's details; undefined while they are on screen beside the view. */
		ondetails: (() => void) | undefined;
	}
	let {
		w,
		item,
		card = false,
		held = false,
		onpick,
		readOnly,
		stop,
		onfocus,
		ondetails,
	}: Props = $props();
	const uid = $props.id();

	const open = $derived(w.open === item.task);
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
	const moves = $derived(
		COLUMNS.filter((c) => c !== item.column && !(item.milestone && c === 'doing')),
	);
	// Done first: it is what a person does most. Then on to the work, then back.
	const ORDER: readonly BoardColumn[] = ['doing', 'done', 'todo'];
	const label = (to: BoardColumn): string =>
		to === 'doing' && item.column === 'done' ? S.reopen : S.move[to];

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

<li class="row" class:card class:open data-task={item.task} data-column={item.column} class:held>
	<!-- svelte-ignore a11y_click_events_have_key_events (WorkView handles the keys of every row) -->
	<div
		class="head"
		data-key="task:{item.task}"
		role="button"
		tabindex={stop ? 0 : -1}
		aria-expanded={open}
		aria-controls={open ? `${uid}-more` : undefined}
		aria-keyshortcuts={card && !readOnly ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined}
		class:grab={onpick !== undefined}
		onpointerdown={(e) => onpick?.(e, e.currentTarget.parentElement as HTMLElement)}
		onclick={() => w.press(item.task)}
		{onfocus}
	>
		<span class="name">
			{#if item.milestone}<span class="diamond" aria-hidden="true"></span>{/if}{item.name}
		</span>
		{#if card && item.path.length > 0}<span class="path">{item.path.join(' › ')}</span>{/if}
		<span class="meta">
			{#if item.column === 'doing' && item.recorded !== null}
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
		</span>
	</div>
	{#if open}
		<div class="more" id="{uid}-more" role="group" aria-label={S.actionsFor(item.name)}>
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
				<div class="moves">
					{#each ORDER.filter((c) => moves.includes(c)) as to (to)}
						<button
							type="button"
							data-act={to}
							class:primary={to === (item.column === 'todo' && !item.milestone ? 'doing' : 'done')}
							onclick={() => void w.move(item, to)}>{label(to)}</button
						>
					{/each}
				</div>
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
					<p class="note" id="{uid}-note">{S.recorded}</p>
				{/if}
			{/if}
			{#if ondetails}
				<button type="button" class="link" onclick={() => details(ondetails)}>{S.details}</button>
			{/if}
		</div>
	{/if}
</li>

<style>
	.row {
		border-block-end: 1px solid var(--color-gantt-border);
		content-visibility: auto;
		contain-intrinsic-block-size: auto 48px;
	}
	.row.open {
		content-visibility: visible;
		background: var(--color-row-selected);
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: 48px;
		padding: var(--space-2) var(--space-4);
		cursor: pointer;
	}
	@media (hover: hover) {
		.row:not(.open) .head:hover {
			background: var(--color-row-hover);
		}
	}
	.head:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
		border-radius: var(--radius-sm);
	}
	.name {
		flex: 1 1 auto;
		min-inline-size: 0;
		overflow: hidden;
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.open .name {
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.diamond {
		display: inline-block;
		inline-size: 8px;
		block-size: 8px;
		margin-inline-end: 8px;
		background: currentColor;
		transform: rotate(45deg);
	}
	.meta {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-muted);
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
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
	.more {
		display: grid;
		gap: var(--space-3);
		max-inline-size: 28rem;
		padding: 0 var(--space-4) var(--space-4);
	}
	.more p {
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
	.moves {
		display: flex;
		gap: var(--space-3);
	}
	.moves button {
		flex: 1 1 0;
		display: inline-grid;
		place-items: center;
		min-block-size: var(--size-tap);
		padding-inline: var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.moves .primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	.progress {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
	}
	.progress label {
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.more .note {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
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
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	/* A card of the board. */
	.card {
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		contain-intrinsic-block-size: auto 84px;
	}
	/* Still drawn when the board has scrolled it away: the finger's events go to it. */
	.card.held {
		content-visibility: visible;
		opacity: 0.4;
	}
	/* A held finger picks the card up: no text selection and no menu of the browser's. */
	.grab {
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.card.open {
		border-color: var(--color-accent);
	}
	.card .head {
		display: grid;
		gap: 4px;
		padding: var(--space-3);
		border-radius: var(--radius-md);
	}
	.card .name {
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.card .path {
		overflow: hidden;
		font-size: var(--text-xs);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.card .meta {
		min-block-size: 22px;
		font-size: var(--text-xs);
	}
	.card .who {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		margin-inline-start: auto;
	}
	.card .more {
		padding: 0 var(--space-3) var(--space-3);
	}
	.card .moves button {
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
	}
	@media (pointer: coarse) {
		.card .moves button {
			min-block-size: var(--size-tap);
		}
	}
</style>
