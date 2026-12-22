<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Recording the work a person did on a task (phase-5.md, release 4), opened in place: in an opened task of
	the Work view, and under a task in the details of a person's lane. It proposes the days that are not
	recorded yet up to the status date, and lists what is recorded, each with its removal. A record is one
	`booking` line of the task (tjp/edit/bookings.ts); the engine plans the rest of the task after the
	status date. Loading this module also brings the edits themselves (`addHandlers`).
-->
<script lang="ts">
	import { createTimeZoneHost } from '../../engine/timezone';
	import { runIntent } from '../../lib/calendar/run';
	import type { GanttCalendar } from '../../lib/gantt/ticks';
	import { memoZones } from '../../lib/gantt/zones';
	import { assignable } from '../../lib/inspector/task';
	import { finishScenario } from '../../lib/schedule/finish';
	import type { AppState } from '../../lib/state/app.svelte';
	import { trackingStrings } from '../../lib/strings-tracking';
	import '../../lib/tjp/edit/bookings';
	import { bookingScenario, inScenario } from '../../lib/tjp/edit/bookings-checks';
	import { topScenario } from '../../lib/tjp/edit/dep-graph';
	import type { BookingSite, SourceRange } from '../../lib/tjp/index';
	import {
		proposed,
		recordable,
		recordedDates,
		recordText,
		type RecordForm,
		type RecordRefusal,
	} from '../../lib/tracking/record';
	import Icon from '../Icon.svelte';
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
	/** The scenario work is recorded in, as an edit names it (null: the top one). */
	const scenario = $derived(
		index && app.workspace ? bookingScenario(app.workspace.snapshot(), index) : null,
	);
	const shown = $derived(scenario ?? (result ? finishScenario(result) : null));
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
	interface Line {
		readonly at: SourceRange;
		readonly resource: string;
		readonly name: string;
		readonly start: number;
		readonly end: number;
	}
	const lines = $derived.by((): readonly Line[] => {
		if (!cal) return [];
		const min = (epoch: number): number => Math.round((epoch - cal.startEpoch) / 60);
		return sites
			.flatMap((b) =>
				b.resource === null || b.textOnly
					? []
					: (b.intervals ?? []).map((iv) => ({
							at: iv.at,
							resource: b.resource as string,
							name: people.find((p) => p.id === b.resource)?.name ?? (b.resource as string),
							start: min(iv.start),
							end: min(iv.end),
						})),
			)
			.sort((a, b) => a.start - b.start);
	});
	/** Some of them the text alone can change. */
	const hidden = $derived(sites.some((b) => b.resource === null || b.textOnly || !b.intervals));

	const range = $derived(project && cal ? recordable(project, cal) : null);
	const mine = $derived(
		lines.filter((l) => l.resource === who?.id).map((l) => [l.start, l.end] as const),
	);
	const start = $derived<RecordForm>(
		range && cal
			? proposed(range, cal, { start: facts?.start ?? null, end: facts?.end ?? null }, mine)
			: { from: '', to: '', fromTime: '', toTime: '' },
	);
	let draft = $state.raw<RecordForm | null>(null);
	const form = $derived(draft ?? start);
	let times = $state(false);
	let problem = $state<RecordRefusal | null>(null);
	let busy = $state(false);

	/** The person's working time; days without any would book nothing. */
	const working = $derived.by(() => {
		const r = result?.resources.find((x) => x.id === who?.id);
		return (shown && r?.scenarios[shown]?.workingTime) || (project?.workingTime ?? []);
	});
	/** Everything up to the status date is recorded, and nobody asked for other days. */
	const all = $derived(
		draft === null &&
			project !== null &&
			cal !== null &&
			recordedDates(start, project, cal, mine, working) === 'recorded',
	);

	function change(part: keyof RecordForm, value: string): void {
		problem = null;
		draft = { ...form, [part]: value };
	}
	function pick(id: string): void {
		picked = id;
		draft = null;
		problem = null;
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
		const days = recordedDates(form, project, cal, mine, working);
		if (typeof days === 'string') {
			problem = days;
			return;
		}
		problem = null;
		busy = true;
		const r = await runIntent(
			app.edits,
			{ type: 'addBooking', task, resource: who.id, ...days, scenario },
			{ text: S.done(who.name), approx: false },
			ask,
		);
		busy = false;
		// The next days are proposed; a refusal has its sentence in the toast, and the days stay.
		if (r.status === 'applied') {
			draft = null;
			times = false;
		}
	}
	async function remove(l: Line): Promise<void> {
		if (!index || !app.edits) return;
		await runIntent(
			app.edits,
			{ type: 'removeBooking', task, booking: l.at, basedOn: index.version },
			{ text: S.removed(l.name), approx: false },
			ask,
		);
	}
</script>

<section class="record" aria-labelledby="{uid}-title" data-testid="record-work">
	<h3 id="{uid}-title">{S.title}</h3>
	{#if lines.length > 0}
		<ul aria-label={S.recorded}>
			{#each lines as l (`${l.at.file}:${l.at.from}`)}
				{@const days = cal ? recordText(cal, l.start, l.end) : ''}
				<li>
					<span
						>{#if !fixed}<b>{l.name}</b>{' '}{/if}{days}</span
					>
					<button
						type="button"
						class="remove"
						aria-label={S.remove(l.name, days)}
						title={S.remove(l.name, days)}
						onclick={() => void remove(l)}><Icon name="close" size={16} /></button
					>
				</li>
			{/each}
		</ul>
	{/if}
	{#if hidden}<p class="note">{S.asText}</p>{/if}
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
			{#if all}
				<p class="note wide">{S.all(who.name)}</p>
				<button type="button" class="link wide" onclick={() => (draft = start)}>{S.other}</button>
			{:else}
				{#each ['from', 'to'] as const as part (part)}
					{@const time = part === 'from' ? 'fromTime' : 'toTime'}
					<label for="{uid}-{part}">{S[part]}</label>
					<span class="when">
						<input
							id="{uid}-{part}"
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
				{#if problem}<p class="problem wide" role="alert">{S.problem[problem](who.name)}</p>{/if}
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
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-block-size: 36px;
		border-block-end: 1px solid var(--color-border);
		font-variant-numeric: tabular-nums;
	}
	b {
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
	.remove {
		display: grid;
		place-items: center;
		inline-size: 36px;
		margin-inline-end: calc(-1 * var(--space-2));
		padding: 0;
		border: 0;
		border-radius: var(--radius-pill);
		background: none;
		color: var(--color-text-muted);
	}
	.remove:hover {
		background: var(--color-row-hover);
		color: var(--color-text);
	}
	button:focus-visible,
	input:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		li,
		button,
		input {
			min-block-size: var(--size-tap);
		}
		.remove {
			inline-size: var(--size-tap);
		}
		/* iOS zooms the page into a smaller field. */
		input {
			font-size: 1rem;
		}
	}
</style>
