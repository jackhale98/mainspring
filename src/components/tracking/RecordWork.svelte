<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Recording the work a person did on a task (phase-5.md, release 4), opened in place: in an opened task of
	the Work view, and under a task in the details of a person's lane. It proposes the days that are not
	recorded yet up to the status date, and lists what is recorded, each with its removal. A record is one
	`booking` line of the task (tjp/edit/bookings.ts); the engine plans the rest of the task after the
	status date. Loading this module also brings the edits themselves (`addHandlers`). On days that are
	frozen (ADR-0029) the record takes the place of what was frozen for the person, and the form says whose
	work that was (lib/tracking/record-frozen.ts, loaded for a plan with recorded work of a freeze).

	Over 400 lines: the form, the edit it asks for and its style are one piece of one form.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { createTimeZoneHost } from '../../engine/timezone';
	import { runIntent } from '../../lib/calendar/run';
	import type { GanttCalendar } from '../../lib/gantt/ticks';
	import { memoZones } from '../../lib/gantt/zones';
	import { assignable } from '../../lib/inspector/task';
	import { scenarioChain } from '../../lib/schedule/scenarios';
	import { shownScenario } from '../../lib/schedule/finish';
	import type { AppState } from '../../lib/state/app.svelte';
	import { trackingStrings } from '../../lib/strings-tracking';
	import '../../lib/tjp/edit/bookings';
	import { bookingScenario, inScenario } from '../../lib/tjp/edit/bookings-checks';
	import { topScenario } from '../../lib/tjp/edit/dep-graph';
	import type { BookingSite } from '../../lib/tjp/index';
	import type { EditIntent, IntentOf } from '../../lib/tjp/edit/types';
	import {
		hasTextOnly,
		recordLines,
		recordScenario,
		type RecordLine,
	} from '../../lib/tracking/lines';
	import {
		proposed,
		recordable,
		recordedDates,
		type RecordForm,
		type RecordRefusal,
	} from '../../lib/tracking/record';
	import RecordedList from './RecordedList.svelte';
	import Select from '../ui/Select.svelte';

	interface Props {
		app: AppState;
		task: string;
		/** Whose work it starts with; null for the first person booked on the task. */
		person: string | null;
		/** The person is given (their lane): there is no choice of another. */
		fixed?: boolean;
	}
	let { app, task, person, fixed = false }: Props = $props();
	const S = trackingStrings.record;
	const uid = $props.id();
	const zones = memoZones(createTimeZoneHost());

	const result = $derived(app.run?.lastGood?.result ?? null);
	const project = $derived(result?.project ?? null);
	const index = $derived(app.index);
	const cal = $derived<GanttCalendar | null>(
		project && {
			startEpoch: Date.parse(project.start) / 1000,
			env: { zone: project.timezone, zones },
		},
	);
	const top = $derived(index ? topScenario(index) : null);
	/** The scenario work is recorded in, as an edit names it (null: the top one). */
	const scenario = $derived(
		index && top !== null && app.workspace
			? recordScenario(
					bookingScenario(app.workspace.snapshot(), index),
					top,
					project?.trackingScenario ?? null,
					app.scenarios.writes,
				)
			: null,
	);
	const views = $derived(result ? shownScenario(result) : null);
	/** Said when the views show another scenario: whether the record changes it too. */
	const elsewhere = $derived.by(() => {
		const id = scenario ?? top;
		if (id === null || views === null || id === views) return null;
		const name = (x: string): string => project?.scenarios.find((s) => s.id === x)?.name ?? x;
		const taken = project?.trackingScenario === id && scenarioChain(project, views).includes(id);
		return (taken ? S.shared : S.elsewhere)(name(id), name(views));
	});
	const shown = $derived(scenario ?? views);
	const facts = $derived(
		shown === null ? null : (result?.tasks.find((t) => t.id === task)?.scenarios[shown] ?? null),
	);

	const people = $derived.by(() => {
		const all = index ? assignable(index) : [];
		const on = new Set(facts?.allocated ?? []);
		return [...all.filter((p) => on.has(p.id)), ...all.filter((p) => !on.has(p.id))];
	});
	let picked = $state<string | null>(null);
	const who = $derived(
		people.find((p) => p.id === (picked ?? person)) ?? (fixed ? null : (people[0] ?? null)),
	);

	const sites = $derived.by((): readonly BookingSite[] => {
		if (!index) return [];
		const sc = scenario ?? topScenario(index);
		return index.bookings.filter(
			(b) => b.task === task && inScenario(index, b, sc) && (!fixed || b.resource === person),
		);
	});
	const nameOfPerson = (r: string): string => people.find((p) => p.id === r)?.name ?? r;
	const lines = $derived(cal ? recordLines(sites, cal.startEpoch, nameOfPerson) : []);

	const loadFrozen = () => import('../../lib/tracking/record-frozen');
	/** Whether the plan may have frozen work: a bookings file of a freeze is read. */
	const maybeFrozen = $derived(
		index?.bookings.some((b) => b.statement.file.endsWith('-bookings.tji')) ?? false,
	);
	let frozen = $state.raw<Awaited<ReturnType<typeof loadFrozen>> | null>(null);
	$effect(() => {
		if (maybeFrozen)
			void loadFrozen().then(
				(m) => (frozen = m),
				() => undefined,
			);
	});

	const range = $derived(project && cal ? recordable(project, cal) : null);
	const mine = $derived(
		lines.filter((l) => l.resource === who?.id).map((l) => [l.start, l.end] as const),
	);
	/** The person's working time; days without any would book nothing. */
	const working = $derived.by(() => {
		const r = result?.resources.find((x) => x.id === who?.id);
		return (shown && r?.scenarios[shown]?.workingTime) || (project?.workingTime ?? []);
	});
	/** Null when nothing is left to record. */
	const start = $derived(
		range && cal
			? proposed(
					range,
					cal,
					{ start: facts?.start ?? null, end: facts?.end ?? null },
					mine,
					working,
				)
			: null,
	);
	let draft = $state.raw<RecordForm | null>(null);
	const form = $derived<RecordForm>(
		draft ?? start ?? { from: range?.last ?? '', to: range?.last ?? '', fromTime: '', toTime: '' },
	);
	let times = $state(false);
	let problem = $state<RecordRefusal | null>(null);
	/** Why frozen days cannot give way. */
	let refusal = $state<string | null>(null);
	let busy = $state(false);
	/** Just recorded: the days shut, so that a second press does not record the next ones too. */
	let recorded = $state(false);
	let asked = $state(false);
	const shut = $derived(!asked && (recorded || start === null));
	/** The booking the form asks for, or why there is none; `over`: the frozen work gives way. */
	function booked(
		resource: string,
		over: typeof frozen,
	): IntentOf<'addBooking'> | RecordRefusal | null {
		if (!project || !cal) return null;
		// Frozen work gives way, so it is not "recorded already".
		const hand = over
			? recordLines(over.byHand(sites, entryOf()), cal.startEpoch, nameOfPerson)
					.filter((l) => l.resource === resource)
					.map((l) => [l.start, l.end] as const)
			: mine;
		const days = recordedDates(form, project, cal, hand, working);
		return typeof days === 'string'
			? days
			: { type: 'addBooking', task, resource, ...days, scenario };
	}
	const entryOf = (): string => app.workspace?.snapshot().entry ?? '';
	/** What the days of the form would do to frozen work, or why they cannot: said before the press. */
	const said = $derived.by(() => {
		const ws = app.workspace?.snapshot();
		const days = frozen && cal ? frozen.daysOf(form, cal) : null;
		if (!frozen || !days || !ws || !index || !who || !result || !cal) return null;
		const booking = booked(who.id, frozen);
		if (!booking || typeof booking === 'string') return null;
		const over = frozen.overFrozen(ws, index, { booking, days, result, cal });
		return over.replaces ?? over.refused;
	});
	let title: HTMLHeadingElement;
	let more = $state<HTMLButtonElement>();
	let first = $state<HTMLInputElement>();

	function change(part: keyof RecordForm, value: string): void {
		problem = refusal = null;
		draft = { ...form, [part]: value };
	}
	function pick(id: string): void {
		picked = id;
		draft = null;
		problem = refusal = null;
		recorded = asked = false;
	}
	async function another(): Promise<void> {
		asked = true;
		await tick();
		first?.focus();
	}
	/** A press anywhere on a date opens its picker, as in the details (DateInput.svelte). */
	function open(e: MouseEvent & { currentTarget: HTMLInputElement }): void {
		try {
			e.currentTarget.showPicker();
		} catch {
			// No picker here, or it is open already.
		}
	}
	const ask = (m: string): boolean => globalThis.confirm(m);

	async function record(): Promise<void> {
		if (!project || !cal || !who || !app.edits || busy) return;
		busy = true;
		const edit = await recordEdit(who.id);
		if (edit) {
			const r = await runIntent(app.edits, edit, { text: S.done(who.name), approx: false }, ask);
			busy = false;
			if (r.status === 'applied') await done();
		} else busy = false;
	}
	/** The edit the form asks for; null when it says why there is none. */
	async function recordEdit(resource: string): Promise<EditIntent | null> {
		problem = refusal = null;
		let over: typeof frozen = null;
		if (maybeFrozen) {
			over = await loadFrozen().catch(() => null);
			if (!over) {
				refusal = S.loadFailed;
				return null;
			}
		}
		const booking = booked(resource, over);
		if (booking === null || typeof booking === 'string') {
			problem = booking;
			return null;
		}
		const days = cal && over?.daysOf(form, cal);
		const ws = app.workspace?.snapshot();
		if (!over || !days || !ws || !index || !result || !cal) return booking;
		const r = over.frozenRecord(ws, index, { booking, days, result, cal });
		if ('intent' in r) return r.intent;
		refusal = r.refused;
		return null;
	}
	async function done(): Promise<void> {
		// The next days are proposed; a refusal has its sentence in the toast, and the days stay.
		draft = null;
		times = asked = false;
		recorded = true;
		await tick();
		more?.focus();
	}
	async function remove(l: RecordLine): Promise<void> {
		if (!index || !app.edits) return;
		await runIntent(
			app.edits,
			{ type: 'removeBooking', task, booking: l.at, basedOn: index.version },
			{ text: S.removed(l.name), approx: false },
			ask,
		);
		recorded = false;
		// Its button is gone.
		title.focus();
	}
</script>

<section class="record" aria-labelledby="{uid}-title" data-testid="record-work">
	<h3 id="{uid}-title" tabindex="-1" bind:this={title}>
		{fixed && who ? S.titleFor(who.name) : S.title}
	</h3>
	{#if lines.length > 0 && cal}
		<RecordedList {lines} {cal} named={!fixed} onremove={(l) => void remove(l)} />
	{/if}
	{#if elsewhere}<p class="note">{elsewhere}</p>{/if}
	{#if hasTextOnly(sites)}<p class="note">{S.asText}</p>{/if}
	{#if !range}
		<p class="note">{S.nothingYet}</p>
	{:else if who}
		<div class="form">
			{#if !fixed}
				<label for="{uid}-who">{S.person}</label>
				<Select
					id="{uid}-who"
					value={who.id}
					options={people.map((p) => ({ value: p.id, label: p.name }))}
					onchange={pick}
				/>
			{/if}
			{#if shut}
				{#if start === null}<p class="note wide">{S.all(who.name)}</p>{/if}
				<button type="button" class="link wide" bind:this={more} onclick={() => void another()}
					>{S.other}</button
				>
			{:else}
				{#each ['from', 'to'] as const as part (part)}
					{@const time = part === 'from' ? 'fromTime' : 'toTime'}
					<label for="{uid}-{part}">{S[part]}</label>
					<span class="when">
						<input
							id="{uid}-{part}"
							{@attach (el) => {
								if (part === 'from') first = el;
							}}
							type="date"
							min={range.first}
							max={range.last}
							value={form[part]}
							aria-describedby="{uid}-note"
							onclick={open}
							oninput={(e) => change(part, e.currentTarget.value)}
						/>
						{#if times}
							<input
								type="time"
								aria-label={S[time]}
								value={form[time]}
								oninput={(e) => change(time, e.currentTarget.value)}
							/>
						{/if}
					</span>
				{/each}
				{#if problem || refusal}
					<p class="problem wide" role="alert">
						{refusal ?? (problem && S.problem[problem](who.name))}
					</p>
				{:else if said}
					<p class="replaces wide" data-testid="record-replaces">{said}</p>
				{/if}
				<div class="acts wide">
					<button type="button" class="primary" disabled={busy} onclick={() => void record()}
						>{S.record}</button
					>
					{#if !times}
						<button type="button" class="link" onclick={() => (times = true)}>{S.times}</button>
					{/if}
				</div>
				<p class="note wide" id="{uid}-note">{S.note}</p>
			{/if}
		</div>
	{/if}
</section>

<style>
	.record {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-4) var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
	}
	h3 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.form {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--space-2) var(--space-4);
	}
	.wide {
		grid-column: 1 / -1;
	}
	label {
		color: var(--color-text-muted);
	}
	.when {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	input {
		box-sizing: border-box;
		flex: 1 1 8.5rem;
		min-inline-size: 0;
		block-size: 36px;
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
	}
	input[type='time'] {
		flex: 0 1 7rem;
	}
	p {
		margin: 0;
	}
	.note {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.problem {
		color: var(--color-ruby-ink);
	}
	.replaces {
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-brass-wash);
		color: var(--color-brass-ink);
	}
	.acts {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		margin-block-start: var(--space-1);
	}
	button {
		min-block-size: 36px;
		font: inherit;
		cursor: pointer;
	}
	.primary {
		padding-inline: var(--space-4);
		border: 1px solid var(--color-accent);
		border-radius: var(--radius-md);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.primary:disabled {
		opacity: 0.6;
	}
	.link {
		justify-self: start;
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
	}
	button:focus-visible,
	input:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button,
		input {
			min-block-size: var(--size-tap);
		}
		/* iOS zooms the page into a smaller field. */
		input {
			font-size: 1rem;
		}
	}
</style>
