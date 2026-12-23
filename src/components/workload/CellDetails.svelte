<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The cell details (phase-3.md 9.3, 7.1, 10; phase-5.md, release 5c): what a heatmap cell, or a person's
	period in the lanes, is made of. The person and the period, with the buttons to the period before and
	after; "38 of 40 h" with one bar and the band's word (an over cell also says why, a clause each); what
	the hours are worth (efficiency) and the leave when there is any; then the tasks, booked first, then
	held and unmet work, which is read from the schedule and says so.

	A task is one row, its hours and its share of the available time. A press opens, under it, Person and
	the period as two fields: a choice moves the task, the non-drag way to rebalance (WCAG 2.5.7). Alt with
	the arrow keys on the row does the same (up and down by person, left and right by period), which the
	parent sends cumulatively (rebalance-adapter.ts). Held and unmet work moves in time only: it is not
	booked by this person. Then Record work, Show in Gantt and Why here?. A group's cell lists its members'
	tasks without the fields: the person's own cell is where a task moves.

	`place`: in the desktop's shared panel, whose close button and tabs are around it, the first task is
	open from the start; as a card in the grid or over it, it has a close button of its own. Escape closes it.
	Over 400 lines with its styles; the script is small.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { ScheduleResult } from '../../engine/protocol';
	import type { AppState } from '../../lib/state/app.svelte';
	import { workStrings } from '../../lib/strings-work';
	import { workloadStrings as W } from '../../lib/strings-workload';
	import type { SymbolIndex } from '../../lib/tjp/index';
	import { hoursNumber, type CellDetails, type DetailTask } from '../../lib/workload/heat-cell';
	import type { HeatUnit } from '../../lib/workload/heat-prefs';
	import type { BucketKind } from '../../lib/workload/types';
	import LazyMount from '../app/LazyMount.svelte';
	import Icon from '../Icon.svelte';
	import Select from '../ui/Select.svelte';
	import Avatar from '../work/Avatar.svelte';
	import type { WorkPerson } from '../work/work-state.svelte';

	interface Props {
		/** For "Why here?" (the explainer under a task): the app, and the result and text it reads. */
		app: AppState;
		result: ScheduleResult | null;
		index: SymbolIndex | null;
		details: CellDetails;
		/** The person whose cell it is, for their details and for recording their work; null for a group. */
		person: WorkPerson | null;
		unit: HeatUnit;
		zoom: BucketKind;
		/** The people a task can move to (leaf rows), and the periods around the cell's column. */
		people: ReadonlyArray<{ readonly row: number; readonly name: string }>;
		periods: ReadonlyArray<{ readonly col: number; readonly text: string }>;
		place?: 'panel' | 'card';
		/** The task whose bar was pressed (the lanes): it is the open one. */
		task?: string | null;
		onclose: () => void;
		/** The period before (-1) or after (+1). */
		onperiod: (step: -1 | 1) => void;
		/** Moves a task to a person's row or to a column (the fields). */
		onmove: (task: DetailTask, to: { row: number } | { col: number }) => void;
		/** Alt+arrows on a task: person (-1 up, +1 down) or period (-1 left, +1 right). */
		onnudge: (task: DetailTask, axis: 'person' | 'period', step: -1 | 1) => void;
		onnudgeend: () => void;
		onshow: (task: DetailTask) => void;
		/** The last message the rebalance adapter gave (a refusal, "coming"), or ''. */
		note: string;
	}
	let {
		app,
		result,
		index,
		details,
		person,
		unit,
		zoom,
		people,
		periods,
		place = 'card',
		task = null,
		onclose,
		onperiod,
		onmove,
		onnudge,
		onnudgeend,
		onshow,
		note,
	}: Props = $props();

	const D = W.details;
	const i = $derived(details.info);
	const start = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
	const has = (step: -1 | 1): boolean => periods.some((p) => p.col === i.col + step);
	let heading: HTMLHeadingElement | undefined = $state();

	onMount(() => {
		// The details take the focus when they open from the keyboard; a click leaves it on the plot.
		if (document.activeElement?.closest('[data-testid="heat-grid"], [data-testid="lane-grid"]')) {
			void tick().then(() => heading?.focus());
		}
	});

	/** The load: the bar is the available time, or the booked time when that is more. */
	const left = $derived((i.limit ?? i.available) - i.booked);
	const word = $derived(
		i.band !== 'spare'
			? W.band[i.band]
			: left > 0
				? D.free(hoursNumber(left))
				: i.limit !== null
					? D.atLimit
					: W.band.spare,
	);
	const share = (minutes: number): number =>
		(100 * Math.max(0, minutes)) / Math.max(1, i.booked, i.available);
	const more = $derived(
		[
			unit === 'percent' && i.percent !== null ? W.percent(Math.round(i.percent)) : '',
			i.booked > 0 && details.effective !== Math.round(i.booked)
				? D.effective(hoursNumber(details.effective)) +
					(person
						? `, ${D.efficiency(Math.round((100 * details.effective) / i.booked) / 100)}`
						: '')
				: '',
			i.limit !== null ? D.limit(hoursNumber(i.limit)) : '',
			i.leave > 0 ? D.leave(hoursNumber(i.leave)) : '',
		].filter((s) => s !== ''),
	);

	const groups = $derived(
		(['booked', 'held', 'unmet'] as const).map((kind) => ({
			kind,
			title: kind === 'booked' ? D.kind.booked : D.kind[kind](i.who),
			tasks: details.tasks.filter((t) => t.kind === kind),
		})),
	);
	/** The open task. The same one stays open in the next period; '' is all closed, by the person. */
	let chosen = $state<string | null>(null);
	const keyOf = (t: DetailTask): string => `${t.kind}:${t.task}`;
	const open = $derived.by(() => {
		if (chosen !== null && details.tasks.some((t) => keyOf(t) === chosen)) return chosen;
		if (chosen !== null) return null;
		const first =
			details.tasks.find((t) => t.task === task) ??
			(place === 'panel' ? details.tasks[0] : undefined);
		return first ? keyOf(first) : null;
	});
	$effect(() => {
		if (task !== null) chosen = null;
	});
	/** What shows under the open task's actions: for that person and task only, whatever cell is next. */
	let asked = $state<{ what: 'record' | 'why'; at: string } | null>(null);
	const here = $derived(`${person?.id ?? i.who} ${open ?? ''}`);
	const below = $derived(asked?.at === here ? asked.what : null);
	const ask = (what: 'record' | 'why'): void =>
		void (asked = below === what ? null : { what, at: here });
	function toggle(t: DetailTask): void {
		chosen = open === keyOf(t) ? '' : keyOf(t);
		asked = null;
	}

	let nudged = false;
	function taskKey(e: KeyboardEvent, t: DetailTask): void {
		if (e.key === 'Enter' && nudged) {
			// Enter ends the moves of the arrow keys; it does not also press the row.
			e.preventDefault();
			nudged = false;
			onnudgeend();
			return;
		}
		if (!e.altKey || e.ctrlKey || e.metaKey || !e.key.startsWith('Arrow') || details.group) return;
		const axis = e.key === 'ArrowUp' || e.key === 'ArrowDown' ? 'person' : 'period';
		// A waiting task is not booked by this person: it moves in time, never to another person
		// (the planner would refuse it as `not-booked`).
		if (axis === 'person' && t.kind !== 'booked') return;
		e.preventDefault();
		nudged = true;
		onnudge(t, axis, e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1);
	}
	/** A choice moves the task; the field shows the plan's value again until the plan has changed. */
	function choose(value: string, t: DetailTask, axis: 'person' | 'period'): false {
		const n = Number(value);
		if (value !== '' && !Number.isNaN(n)) {
			moving = `${i.row} ${i.col}`;
			onmove(t, axis === 'person' ? { row: n } : { col: n });
		}
		return false;
	}
	// The moved task leaves with the field that had the focus: the heading takes it.
	let moving: string | null = null;
	$effect(() => {
		const cell = `${details.info.row} ${details.info.col}`;
		if (moving !== cell) moving = null;
		if (moving === null) return;
		void tick().then(() => {
			if (document.activeElement !== document.body) return;
			moving = null;
			heading?.focus();
		});
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
	class="details {place}"
	aria-label={D.region}
	data-testid="cell-details"
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onclose();
		}
	}}
>
	<header>
		{#if person}<Avatar {person} />{/if}
		<h2 tabindex="-1" bind:this={heading}>
			<span class="who">{i.who}</span><span class="sr-only">, </span><span class="period"
				>{start(i.period)}</span
			>
		</h2>
		<button
			type="button"
			class="icon"
			aria-label={D.before[zoom]}
			title={D.before[zoom]}
			disabled={!has(-1)}
			onclick={() => onperiod(-1)}><Icon name="chevronLeft" size={18} /></button
		>
		<button
			type="button"
			class="icon"
			aria-label={D.after[zoom]}
			title={D.after[zoom]}
			disabled={!has(1)}
			onclick={() => onperiod(1)}><Icon name="chevronRight" size={18} /></button
		>
		{#if place === 'card'}
			<button type="button" class="icon" onclick={onclose} aria-label={D.close}>
				<Icon name="close" size={16} />
			</button>
		{/if}
	</header>

	<div class="load">
		<p class="sum">
			<strong>{D.ofHours(hoursNumber(i.booked), hoursNumber(i.available))}</strong>
			<span class="band {i.band}" data-testid="cell-band" data-band={i.band}>{word}</span>
		</p>
		<div class="bar" aria-hidden="true">
			<i style:inline-size="{share(Math.min(i.booked, i.available))}%"></i>
			<i class="over" style:inline-size="{share(i.booked - i.available)}%"></i>
			{#if i.limit !== null}<b style:inset-inline-start="{share(i.limit)}%"></b>{/if}
		</div>
		{#if more.length > 0}<p class="more">{more.join(' · ')}</p>{/if}
		{#each details.why as sentence (sentence)}<p class="reason">{sentence}</p>{/each}
	</div>
	{#if note !== ''}<p class="note" role="status">{note}</p>{/if}

	{#if details.tasks.length === 0}<p class="more">{D.noTasks}</p>{/if}
	{#each groups as g (g.kind)}
		{#if g.tasks.length > 0}
			<div class="group">
				<h3 class:sr-only={g.kind === 'booked' && place === 'card'}>{g.title}</h3>
				<ul>
					{#each g.tasks as t (t.task)}
						{@const isOpen = open === keyOf(t)}
						<li
							data-testid="detail-task"
							data-task={t.task}
							onkeydown={(e) => taskKey(e, t)}
							onfocusout={(e) => {
								if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
								nudged = false;
								onnudgeend();
							}}
						>
							<button
								type="button"
								class="task"
								aria-expanded={isOpen}
								aria-keyshortcuts={details.group
									? undefined
									: 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight'}
								title={details.group ? undefined : D.moveHint}
								onclick={() => toggle(t)}
							>
								<span class="name">{t.name}</span>
								<span class="hours">{D.hoursValue(hoursNumber(t.minutes))}</span>
								<span class="chevron" class:open={isOpen}
									><Icon name="chevronRight" size={14} /></span
								>
								<span class="bar thin" aria-hidden="true"
									><i class={t.kind} style:inline-size="{Math.min(100, share(t.minutes))}%"
									></i></span
								>
							</button>
							{#if isOpen}
								<div class="open">
									{#if !details.group}
										{#if t.kind === 'booked'}
											<label>
												<span>{D.movePerson}</span>
												<Select
													size="sm"
													value={String(i.row)}
													onchange={(v) => choose(v, t, 'person')}
													options={people.map((p) => ({ value: String(p.row), label: p.name }))}
												/>
											</label>
										{/if}
										<label>
											<span>{W.level[zoom]}</span>
											<Select
												size="sm"
												value={String(i.col)}
												onchange={(v) => choose(v, t, 'period')}
												options={periods.map((p) => ({
													value: String(p.col),
													label: start(p.text),
												}))}
											/>
										</label>
									{/if}
									<div class="actions">
										{#if person && t.kind === 'booked' && !app.readOnly}
											<button
												type="button"
												aria-expanded={below === 'record'}
												data-testid="record-open"
												onclick={() => ask('record')}>{workStrings.record}</button
											>
										{/if}
										<button type="button" onclick={() => onshow(t)}>{D.showInGantt}</button>
										<button
											type="button"
											aria-expanded={below === 'why'}
											data-testid="why-toggle"
											onclick={() => ask('why')}>{D.whyHere}</button
										>
									</div>
									{#if person && below === 'record' && !app.readOnly}
										<LazyMount
											when
											id="{person.id}:{t.task}"
											load={() => import('../tracking/RecordWork.svelte')}
											props={{ app, task: t.task, person: person.id, fixed: true }}
										/>
									{:else if below === 'why'}
										<div class="why" data-testid="cell-why">
											<LazyMount
												when
												load={() => import('../health/WhyHere.svelte')}
												props={{
													app,
													task: t.task,
													result,
													index,
													ontask: (id: string) => void app.showInGantt(id, null),
												}}
											/>
										</div>
									{/if}
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/each}
	{#if person}
		<button
			type="button"
			class="to-person"
			data-testid="cell-person"
			onclick={(e) => app.openPerson(person.id, e.detail === 0)}>{D.person(person.name)}</button
		>
	{/if}
</section>

<style>
	.details {
		box-sizing: border-box;
		display: grid;
		align-content: start;
		gap: var(--space-3);
		padding: var(--space-4);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-sm);
	}
	/* The panel has its own padding. */
	.panel {
		padding: 0;
	}
	.card {
		gap: var(--space-2);
		padding: var(--space-2) var(--space-4);
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	h2 {
		flex: 1 1 0;
		min-inline-size: 0;
		margin: 0;
		font: inherit;
	}
	.who {
		display: block;
		overflow: hidden;
		font-family: var(--font-display);
		font-size: 1.35rem;
		line-height: 1.15;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.period,
	.more {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.period {
		display: block;
	}
	.icon {
		flex: none;
		display: grid;
		place-items: center;
		inline-size: 32px;
		block-size: 32px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.icon:hover:not(:disabled) {
		background: var(--color-row-hover);
	}
	.icon:disabled {
		opacity: 0.4;
		cursor: default;
	}
	button:focus-visible,
	h2:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 1px;
		border-radius: var(--radius-sm);
	}
	.load {
		display: grid;
		gap: 6px;
	}
	p {
		margin: 0;
	}
	.sum {
		display: flex;
		justify-content: space-between;
		gap: var(--space-3);
		font-variant-numeric: tabular-nums;
	}
	.band {
		font-weight: 600;
	}
	.band.spare,
	.band.off {
		color: var(--color-text-muted);
	}
	.band.over {
		color: var(--color-ruby-ink);
	}
	.bar {
		position: relative;
		display: flex;
		block-size: 8px;
		overflow: hidden;
		border-radius: 5px;
		background: var(--load-off);
	}
	.bar i {
		display: block;
		background: var(--load-full);
	}
	/* As much as the person's limits allow. */
	.bar b {
		position: absolute;
		inset-block: 0;
		inline-size: 2px;
		background: var(--color-text);
	}
	/* Over, and work that is not booked: hatched as in the cells, so not colour alone. */
	.bar .over {
		background: repeating-linear-gradient(
			135deg,
			var(--load-over) 0 3px,
			color-mix(in srgb, var(--load-over), white 35%) 3px 5px
		);
	}
	.bar .held,
	.bar .unmet {
		background: repeating-linear-gradient(135deg, var(--held) 0 3px, transparent 3px 5px);
	}
	.note {
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-brass-wash);
		color: var(--color-brass-ink);
	}
	.group {
		padding-block-start: var(--space-2);
		border-block-start: 1px solid var(--color-border);
	}
	.card .group {
		padding-block-start: 0;
	}
	h3 {
		margin: 0;
		font-size: var(--text-xs);
		font-weight: 650;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li + li {
		border-block-start: 1px solid var(--color-border);
	}
	.task {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto 16px;
		align-items: center;
		gap: 4px var(--space-2);
		inline-size: 100%;
		padding: var(--space-2) 0;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.name {
		overflow-wrap: anywhere;
		font-weight: 600;
	}
	.hours {
		font-variant-numeric: tabular-nums;
	}
	.chevron {
		display: grid;
		place-content: center;
		inline-size: 16px;
		block-size: 16px;
		line-height: 0;
		color: var(--color-text-muted);
		transition: rotate var(--motion-fast);
	}
	.chevron.open {
		rotate: 90deg;
	}
	.thin {
		grid-column: 1 / 3;
		block-size: 4px;
	}
	.open {
		display: grid;
		gap: var(--space-2);
		padding-block-end: var(--space-3);
	}
	.open label {
		display: grid;
		grid-template-columns: 5rem minmax(0, 1fr);
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-4);
	}
	.actions button,
	.to-person {
		min-block-size: 32px;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-brass-ink);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.actions button:hover,
	.to-person:hover {
		text-decoration: underline;
	}
	.to-person {
		justify-self: start;
	}
	.why {
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
	}
	@media (pointer: coarse) {
		.icon {
			inline-size: var(--size-tap);
			block-size: var(--size-tap);
		}
		.task,
		.actions button,
		.to-person {
			min-block-size: var(--size-tap);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.chevron {
			transition: none;
		}
	}
	.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
