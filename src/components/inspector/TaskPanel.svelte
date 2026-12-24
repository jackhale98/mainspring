<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A task's settings in the side panel of a desktop (ADR-0025 #4). What the scheduler made of it comes
	first (the dates and the float), then what a person changes most: size, people, progress and
	dependencies, each on a line with its name. Everything else is in named sections that open in
	place and stay as they were left. A sheet has the short rows instead (TaskDetails.svelte).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tick, untrack } from 'svelte';
	import { floatAmount } from '../../lib/gantt/describe';
	import { tableYear } from '../../lib/gantt/grid';
	import type { GanttModel } from '../../lib/gantt/model';
	import { formatMinutes, yearOf } from '../../lib/gantt/ticks';
	import type { Extras } from '../../lib/inspector/extra-rows';
	import type { LinkFact } from '../../lib/inspector/links';
	import type { RowFact, RowKey } from '../../lib/inspector/rows';
	import { setIn } from '../../lib/inspector/sections';
	import { detailSections } from '../../lib/inspector/sections.svelte';
	import type { TaskDetails } from '../../lib/inspector/task';
	import { strings } from '../../lib/strings';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { detailStrings as D, fieldStrings as T } from '../../lib/strings-details';
	import { getInspector } from './context';
	import { depth } from './depth.svelte';
	import DatesSection from './DatesSection.svelte';
	import DependencyList from './DependencyList.svelte';
	import Facts from './Facts.svelte';
	import DetailSection from './DetailSection.svelte';
	import FlagsField from './FlagsField.svelte';
	import IssueField from './IssueField.svelte';
	import OptionsSection from './OptionsSection.svelte';
	import PeopleSection from './PeopleSection.svelte';
	import ScheduleBlock from './ScheduleBlock.svelte';
	import SizeSection from './SizeSection.svelte';

	interface Props {
		d: TaskDetails;
		model: GanttModel;
		waitsFor: readonly LinkFact[];
		followedBy: readonly LinkFact[];
		facts: readonly RowFact[];
		/** Release 6's settings, once they are read. */
		extras: Extras | null;
		/** Whether issues have a place in this plan. */
		issue: boolean;
		problems: number;
		health: Snippet;
		/** The task's id, and the ways to its text. */
		text: Snippet;
		/** The plan says something about its status. */
		noted: boolean;
		statusRow: Snippet<['main' | 'section']>;
		/** The "Cost" section, while costs are on. */
		costSection: Snippet;
	}
	let {
		d,
		model,
		waitsFor,
		followedBy,
		facts,
		extras,
		issue,
		problems,
		health,
		text,
		noted,
		statusRow,
		costSection,
	}: Props = $props();
	// Where "Status" stands is settled when the task is opened: the first note does not move it.
	const statusFirst = untrack(() => noted);
	const Depth = $derived(depth());
	const { app } = getInspector();
	const uid = $props.id();

	const e = $derived(d.engine);
	const cal = $derived(model.calendar);
	const year = $derived(tableYear(model).year);
	/** "Thu, Mar 12"; with its year when that is not the status date's. */
	const day = (m: number | null) => {
		if (m === null || !cal) return null;
		const other = year !== null && yearOf(cal, m) !== year;
		return {
			text: formatMinutes(cal, m, other ? 'medium' : 'weekday'),
			full: formatMinutes(cal, m),
		};
	};
	const start = $derived(day(e.start));
	// The end is the instant the work stops: the last day worked is the minute before it.
	const end = $derived(
		day(e.start !== null && e.end !== null ? Math.max(e.start, e.end - 1) : null),
	);
	const float = $derived(
		e.floatMin === null
			? T.engine.pending
			: e.floatMin <= 0
				? T.engine.floatNone
				: floatAmount(e.floatMin, model),
	);

	const SCHEDULING = [
		'start',
		'end',
		'minstart',
		'maxend',
		'scheduling',
		'priority',
		'milestone',
	] as const satisfies readonly RowKey[];
	const MORE = ['note', 'responsible', 'flags', 'issue'] as const satisfies readonly RowKey[];
	/** The custom fields the plan sets, by name, for their closed section. */
	const setNames = (list: Extras['custom']): string =>
		list
			.filter((f) => f.summary !== '')
			.map((f) => f.name)
			.join(', ');
	const successors = $derived(followedBy.map((l) => l.succName).join(', '));

	// What the app asks of a closed section opens it first; the section takes the request once it is there.
	$effect(() => {
		const { pick, why } = app.inspector;
		untrack(() => {
			if (pick?.task === d.id && pick.role === 'successor') detailSections.set('successors', true);
			if (why?.task === d.id) detailSections.set('why', true);
		});
	});
	// "Set effort" for a milestone, and a milestone's own question, need nothing of the sections. An
	// effort with nobody on it: the next step is who (T40).
	let people: HTMLElement | undefined = $state();
	$effect(() => {
		if (app.needsPeople !== d.id) return;
		void tick().then(() => people?.scrollIntoView({ block: 'nearest' }));
	});
</script>

{#if e.scheduled}
	<Facts
		testid="task-facts"
		facts={[
			{ label: T.engine.start, value: start?.text, full: start?.full },
			{ label: T.engine.end, value: end?.text, full: end?.full },
			{
				label: `${T.engine.float} ${T.engine.estimate}`,
				value: float,
				critical: e.critical === true,
			},
		]}
	/>
{:else}
	<p class="none">{T.engine.notScheduled}</p>
{/if}

{#if d.declaration === null}
	<div class="main">
		<SizeSection {d} />
		<section class="line" aria-labelledby="{uid}-people" bind:this={people}>
			<h3 id="{uid}-people">{S.section.people}</h3>
			<PeopleSection {d} />
		</section>
		<OptionsSection {d} only="complete" />
		{#if statusFirst}{@render statusRow('main')}{/if}
		<section class="line" aria-labelledby="{uid}-deps">
			<h3 id="{uid}-deps">{S.section.waitsFor}</h3>
			<div data-row>
				<DependencyList task={d.id} {waitsFor} {followedBy} only="predecessor" />
			</div>
		</section>
	</div>
{/if}

<div class="sections">
	{#if problems > 0}
		<section class="health" aria-labelledby="{uid}-health">
			<h3 id="{uid}-health">{strings.health.title}</h3>
			{@render health()}
		</section>
	{/if}
	<DetailSection name="why" label={D.why}>
		<ScheduleBlock {d} {model} />
	</DetailSection>
	{#if d.declaration === null}
		{#if !statusFirst}{@render statusRow('section')}{/if}
		{@render costSection()}
		<DetailSection name="successors" label={S.section.followedBy} value={successors}>
			<div data-row>
				<DependencyList task={d.id} {waitsFor} {followedBy} only="successor" />
			</div>
		</DetailSection>
		<DetailSection name="scheduling" label={D.scheduling} value={setIn(facts, SCHEDULING)}>
			<DatesSection {d} />
			<OptionsSection {d} only="scheduling" />
			<OptionsSection {d} only="priority" />
			<OptionsSection {d} only="milestone" />
		</DetailSection>
		<DetailSection name="more" label={issue ? D.moreIssue : D.more} value={setIn(facts, MORE)}>
			<OptionsSection {d} only="note" />
			<OptionsSection {d} only="responsible" />
			<section class="line" aria-labelledby="{uid}-flags">
				<h4 id="{uid}-flags">{S.field.flags}</h4>
				<FlagsField {d} />
			</section>
			{#if issue}<IssueField {d} />{/if}
		</DetailSection>
		{#if Depth && extras}
			<DetailSection name="limits" label={T.limits.title} value={extras.limits.summary}>
				<Depth.Limits facts={extras.limits} />
			</DetailSection>
			{#if extras.custom.length > 0}
				<DetailSection name="fields" label={T.custom.title} value={setNames(extras.custom)}>
					{#each extras.custom as field (field.attr)}
						<Depth.CustomField {field} />
					{/each}
				</DetailSection>
			{/if}
		{/if}
	{/if}
	<DetailSection name="text" label={D.idAndText} value={d.id}>
		{@render text()}
	</DetailSection>
</div>

<style>
	.none {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.main {
		display: grid;
		gap: var(--space-3);
	}
	/* The name beside the controls, as a field's label (Field.svelte, `data-beside`). */
	.line {
		display: grid;
		grid-template-columns: var(--beside) minmax(0, 1fr);
		align-items: start;
		column-gap: var(--space-3);
		--picker-pull: calc(-1 * (var(--beside) + var(--space-3)));
	}
	h3,
	h4 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.line > h3,
	.line > h4 {
		display: flex;
		align-items: center;
		min-block-size: var(--size-control);
		color: var(--color-text-muted);
		font-weight: 400;
	}
	.health {
		display: grid;
		gap: var(--space-2);
		padding-block: var(--space-3);
		border-block-start: 1px solid var(--color-border);
	}
	.sections {
		border-block-end: 1px solid var(--color-border);
	}
</style>
