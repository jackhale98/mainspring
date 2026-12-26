<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The plan's days as a calendar file (ADR-0031 #6): what goes in, how many events that is, and the
	download. It is made here from the schedule on screen (lib/reports/calendar.ts), without the engine.
-->
<script lang="ts">
	import type { ScheduleResult } from '../../engine/protocol';
	import {
		calendarDays,
		calendarFile,
		calendarPeople,
		CALENDAR_TYPE,
		type CalendarWhat,
	} from '../../lib/reports/calendar';
	import { memoZones } from '../../lib/gantt/zones';
	import { createTimeZoneHost } from '../../engine/timezone';
	import { reportsStrings } from '../../lib/strings-reports';
	import Select from '../ui/Select.svelte';

	interface Props {
		result: ScheduleResult;
		scenario: string;
		onsave: (blob: Blob, ending: string) => void;
	}
	let { result, scenario, onsave }: Props = $props();
	const S = reportsStrings.calendar;
	const uid = $props.id();
	// Without it every plan's days would be UTC's.
	const zones = memoZones(createTimeZoneHost());

	let kind = $state<CalendarWhat['kind']>('milestones');
	const people = $derived(calendarPeople(result, scenario));
	let who = $state('');
	const person = $derived(people.find((p) => p.id === who) ?? people[0]);
	const kinds = $derived(
		(['milestones', 'tasks', 'person'] as const).filter((k) => k !== 'person' || person),
	);
	const input = $derived({
		result,
		scenario,
		calendar: {
			startEpoch: Date.parse(result.project?.start ?? '') / 1000,
			env: { zone: result.project?.timezone ?? null, zones },
		},
		what: (kind === 'person' ? { kind, id: person?.id ?? '' } : { kind }) as CalendarWhat,
	});
	const count = $derived(calendarDays(input).length);

	function save(): void {
		const file = new Blob([calendarFile(input, new Date())], { type: CALENDAR_TYPE });
		onsave(file, kind === 'person' ? `${person?.name ?? ''}.ics` : `${kind}.ics`);
	}
</script>

<form
	class="calendar"
	onsubmit={(e) => {
		e.preventDefault();
		save();
	}}
>
	<p class="hint">{S.hint}</p>
	<fieldset>
		<legend>{S.what}</legend>
		{#each kinds as k (k)}
			<label class="choice">
				<input type="radio" name="{uid}-what" value={k} bind:group={kind} />
				{S[k]}
			</label>
		{/each}
		{#if kind === 'person' && person}
			<div class="who">
				<label class="sr-only" for="{uid}-who">{S.who}</label>
				<Select
					id="{uid}-who"
					value={person.id}
					options={people.map((p) => ({ value: p.id, label: p.name }))}
					onchange={(v) => void (who = v)}
				/>
			</div>
		{/if}
	</fieldset>
	<div class="foot">
		<button type="submit" class="primary" disabled={count === 0}>{S.save}</button>
		<span role="status">{count === 0 ? S.none : S.count(count)}</span>
	</div>
</form>

<style>
	.calendar {
		display: grid;
		gap: var(--space-4);
		justify-items: start;
		max-inline-size: 26rem;
		padding: var(--space-4);
		font-size: var(--text-sm);
	}
	.hint {
		margin: 0;
		color: var(--color-text-muted);
	}
	fieldset {
		display: grid;
		justify-self: stretch;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-block-end: var(--space-1);
		padding: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.choice {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-control);
		cursor: pointer;
	}
	input {
		flex: none;
		inline-size: 1.125rem;
		block-size: 1.125rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.who {
		padding-inline-start: calc(1.125rem + var(--space-3));
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
		color: var(--color-text-muted);
	}
	.primary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-block-size: var(--size-control);
		padding: 0 var(--space-4);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.primary:disabled {
		opacity: 0.55;
		cursor: default;
	}
	:is(button, input):focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
