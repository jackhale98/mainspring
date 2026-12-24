<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The task inspector's body (phase-2.md 9.3; phase-4.md 39, T34): name and id, size, what the
	scheduler made of the task, people, dates, options, flags and links. On a desktop, a side panel: the
	name as its heading, then TaskPanel.svelte. In the sheet of a phone or a tablet, short rows
	(ShortRows.svelte, lib/inspector/rows.ts): what matters first, then what the plan sets, each opened
	by a tap to the same editors, and "Add a setting" for the rest; so no setting is missing. It only draws what lib/inspector/task.ts read
	and sends what the person changes through the edit dispatcher; it never changes the schedule.
	A task declared with a macro is shown read-only with the way to its text.

	Over 400 lines: every setting is one branch of one snippet, drawn in both layouts.
-->
<script lang="ts">
	import { loadStatus } from '../status/status-load';
	import { taskCostPart } from '../costs/load.svelte';
	import type { GanttModel } from '../../lib/gantt/model';
	import type { LinkFact } from '../../lib/inspector/links';
	import type { TaskDetails } from '../../lib/inspector/task';
	import { strings } from '../../lib/strings';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { detailStrings as D, fieldStrings as T } from '../../lib/strings-details';
	import { SvelteSet } from 'svelte/reactivity';
	import { tick, untrack } from 'svelte';
	import { formatMinutes } from '../../lib/gantt/ticks';
	import { isCustom, taskRows, type RowKey } from '../../lib/inspector/rows';
	import { issueOf } from '../../lib/issues/links';
	import LazyMount from '../app/LazyMount.svelte';
	import CommitInput from './CommitInput.svelte';
	import { getInspector } from './context';
	import { depth, keptExtras } from './depth.svelte';
	import DatesSection from './DatesSection.svelte';
	import DependencyList from './DependencyList.svelte';
	import DetailSection from './DetailSection.svelte';
	import DetailRow from './DetailRow.svelte';
	import Field from './Field.svelte';
	import FlagsField from './FlagsField.svelte';
	import IssueField from './IssueField.svelte';
	import OptionsSection from './OptionsSection.svelte';
	import PeopleSection from './PeopleSection.svelte';
	import ScheduleBlock from './ScheduleBlock.svelte';
	import ShortRows from './ShortRows.svelte';
	import SizeSection from './SizeSection.svelte';
	import TaskPanel from './TaskPanel.svelte';
	import { keepFocus } from './keep-focus';

	interface Props {
		d: TaskDetails;
		model: GanttModel;
		waitsFor: readonly LinkFact[];
		followedBy: readonly LinkFact[];
	}
	let { d, model, waitsFor, followedBy }: Props = $props();
	const ctx = getInspector();
	const { app, actions, showInText } = ctx;
	const uid = $props.id();

	// The name as a value of its own: `d` is a new object whenever the details are read again (the
	// selection follows a new id first, the index a moment later), and the field must see a change
	// only when the name changes, or it drops the name just committed (and keys typed after it).
	const name = $derived(d.name);

	// A rename can also set the id of a new task (polish item 15): the details stay mounted
	// (InspectorBody keys them by the selected task, not its id), so the focus stays where it is.
	// Until the index has the new id they show the task under its old one (`renamedFrom`): a name
	// committed in that moment goes to the id the selection has now.
	const rename = async (typed: string): Promise<boolean> => {
		const text = typed.trim();
		if (text === '') return false;
		const sel = app.selection;
		const task = sel.renamedFrom === d.id && sel.task !== null ? sel.task : d.id;
		return (await actions.action({ type: 'rename', task, name: text })).status === 'applied';
	};

	/** The issue it is linked to; undefined for a plan that has nothing to do with issues. */
	const issue = $derived.by(() => {
		const link = app.index ? issueOf(app.index, d.id) : null;
		return link?.number ?? (app.planLocation?.kind === 'github' ? null : undefined);
	});

	// --- The short rows (a sheet).
	const dates = $derived.by(() => {
		const { start, end } = d.engine;
		const cal = model.calendar;
		if (!cal || start === null || end === null) return null;
		return {
			start: formatMinutes(cal, start, 'month-day'),
			// The end is the instant the work stops: the last day worked is the minute before it.
			end: formatMinutes(cal, Math.max(start, end - 1), 'month-day'),
		};
	});
	/** The groups it is in, from the outside. */
	const parents = $derived.by(() => {
		const names: string[] = [];
		let p = d.sym.parent;
		while (p !== null) {
			const up: { name: string | null; parent: string | null } | undefined =
				app.index?.tasks.get(p);
			if (!up) break;
			names.unshift(up.name ?? p);
			p = up.parent;
		}
		return names;
	});
	/** The people as their chips say them, "Ana or Ben" (depth). */
	let kept: { readonly id: string; readonly people: TaskDetails['people'] } | null = null;
	const people = $derived.by(() => {
		const Depth = depth();
		const read = Depth && app.index ? Depth.peopleChips(app, d) : null;
		if (Depth && app.index && read) {
			const index = app.index;
			kept = { id: d.id, people: read.map((p) => ({ ...p, name: Depth.chipText(index, p) })) };
		}
		return kept?.id === d.id ? kept.people : d.people;
	});
	const rows = $derived(
		taskRows({
			d: { ...d, people },
			waitsFor: waitsFor.map((l) => l.predName),
			followedBy: followedBy.map((l) => l.succName),
			dates,
			nameOf: (id) => app.index?.resources.get(id)?.name ?? id,
			...(issue === undefined ? {} : { issue }),
		}),
	);
	// Status notes (ADR-0029): one of the first rows once the plan says something, else offered.
	const noted = $derived(
		d.sym.attrs.some((a) => a.keyword === 'journalentry') ||
			Object.hasOwn(app.run?.lastGood?.result.journal?.alerts ?? {}, d.id),
	);
	const readExtras = keptExtras(app);
	const extras = $derived(readExtras('task', d.id, { issue: issue !== undefined }));
	// Costs (ADR-0030): their rows are a chunk's, fetched only for a plan with costs.
	const costs = $derived(taskCostPart(!!app.run?.lastGood?.result.costs && d.declaration === null));
	const costRows = $derived(costs?.costRows(app, d.id) ?? []);
	const allRows = $derived({
		main: rows.main,
		other: [
			...costRows,
			{
				key: 'status' as const,
				label: D.label.status,
				value: noted ? '' : D.notSet,
				unset: !noted,
			},
			...rows.other,
			...(extras ? (depth()?.extraRows(extras) ?? []) : []),
		],
	});
	/** The rows that are open. A task with nobody's effort to book opens its size: it has a notice. */
	const open = new SvelteSet<RowKey>(untrack(() => (d.openEnded ? ['size' as const] : [])));
	/** The settings picked from "Add a setting": they stay while the task is selected, also when empty. */
	const added = new SvelteSet<RowKey>();
	// What the app asks of a section opens its row first: the size ("Set effort"), a link to add, and
	// "Why here?". The section takes the request itself once it is mounted.
	$effect(() => {
		if (!ctx.short) return;
		const { pick, why } = app.inspector;
		if (pick?.task === d.id) {
			const key = pick.role === 'predecessor' ? 'waitsFor' : 'followedBy';
			untrack(() => {
				added.add(key);
				open.add(key);
			});
		}
		if (why?.task === d.id) untrack(() => open.add('schedule'));
	});
	/** Plan health's findings about the task (T35). */
	const problems = $derived(app.health.byTask.get(d.id)?.length ?? 0);
	let healthOpen = $state(false);
	let body: HTMLDivElement | undefined = $state();
	// An effort with nobody on it: the next step is who, so that row opens (T40).
	$effect(() => {
		if (!ctx.short || app.needsPeople !== d.id) return;
		untrack(() => open.add('people'));
		void tick().then(() =>
			body?.querySelector('[data-detail="people"]')?.scrollIntoView({ block: 'nearest' }),
		);
	});
	/** The size row opens for a "Set effort": its field is not there yet to take the focus itself. */
	let sizeWanted = $state(false);
	let sizeAsked = untrack(() => app.inspector.sizeFocus);
	$effect(() => {
		if (app.inspector.sizeFocus === sizeAsked) return;
		sizeAsked = app.inspector.sizeFocus;
		untrack(() => {
			sizeWanted = !open.has('size');
			open.add('size');
		});
	});
</script>

{#snippet health()}
	<LazyMount when load={() => import('../health/TaskHealth.svelte')} props={{ app, task: d.id }} />
{/snippet}

{#snippet statusValue(key: string)}
	{#if key === 'status' && noted}
		<LazyMount when load={loadStatus} props={{ kind: 'summary', app, task: d.id }} />
	{/if}
{/snippet}

{#snippet editor(key: RowKey)}
	{#if key === 'status'}
		<LazyMount
			when
			load={loadStatus}
			props={{ kind: 'body', app, task: d.id, onshow: showInText }}
		/>
	{:else if key === 'cost' || key === 'charge'}
		{#if costs}<costs.default {app} task={d.id} part={key} onshow={showInText} />{/if}
	{:else if key === 'size'}
		<SizeSection {d} focusNow={sizeWanted} />
	{:else if key === 'people'}
		<PeopleSection {d} />
	{:else if key === 'schedule'}
		<ScheduleBlock {d} {model} />
	{:else if key === 'waitsFor' || key === 'followedBy'}
		<DependencyList
			task={d.id}
			{waitsFor}
			{followedBy}
			only={key === 'waitsFor' ? 'predecessor' : 'successor'}
		/>
	{:else if key === 'start' || key === 'end' || key === 'minstart' || key === 'maxend'}
		<DatesSection {d} only={key} />
	{:else if key === 'flags'}
		<FlagsField {d} />
	{:else if key === 'issue'}
		<IssueField {d} />
	{:else if key === 'limits'}
		{@const Depth = depth()}
		{#if Depth && extras}<Depth.Limits facts={extras.limits} />{/if}
	{:else if isCustom(key)}
		{@const Depth = depth()}
		{@const field = extras?.custom.find((f) => `custom:${f.attr}` === key)}
		{#if Depth && field}<Depth.CustomField {field} />{/if}
	{:else if key !== 'shifts' && key !== 'placeholder'}
		<OptionsSection {d} only={key} />
	{/if}
{/snippet}

<div class="task" bind:this={body} {@attach keepFocus} data-beside={ctx.short ? undefined : ''}>
	{#if d.declaration}
		<p class="notice">{T.declarationTextOnly}</p>
	{/if}
	{#if ctx.short}
		<div class="who" data-beside="sheet">
			<Field label={S.field.name}>
				{#snippet children({ id, disabled, describedby })}
					<CommitInput
						{id}
						value={name}
						disabled={disabled || d.declaration !== null}
						{describedby}
						oncommit={rename}
					/>
				{/snippet}
			</Field>
			{@render id()}
		</div>
		{#if d.declaration === null}
			<div class="list">
				{#if problems > 0}
					<DetailRow
						name="health"
						label={strings.health.title}
						value={strings.health.problems(problems)}
						open={healthOpen}
						onopen={(on) => (healthOpen = on)}
					>
						{@render health()}
					</DetailRow>
				{/if}
				<ShortRows
					rows={allRows}
					{open}
					{added}
					{editor}
					lead={statusValue}
					multi={(k) => k === 'limits' || k === 'cost' || k === 'charge'}
				/>
			</div>
		{:else}
			<section aria-labelledby="{uid}-schedule">
				<h3 id="{uid}-schedule">{S.section.schedule}</h3>
				<ScheduleBlock {d} {model} />
			</section>
			{#if problems > 0}
				<section aria-labelledby="{uid}-health">
					<h3 id="{uid}-health">{strings.health.title}</h3>
					{@render health()}
				</section>
			{/if}
		{/if}
		{@render source()}
	{:else}
		<div>
			<CommitInput
				id="{uid}-name"
				title
				label={S.field.name}
				value={name}
				disabled={d.declaration !== null}
				oncommit={rename}
			/>
			{#if parents.length > 0}<p class="parents">{D.parts(parents)}</p>{/if}
		</div>
		<TaskPanel
			{d}
			{model}
			{waitsFor}
			{followedBy}
			facts={rows.other}
			{extras}
			issue={issue !== undefined}
			{problems}
			{health}
			{text}
			{noted}
			{statusRow}
			{costSection}
		/>
	{/if}
</div>

{#snippet costSection()}
	{#if costs && costRows[0]}
		<DetailSection name="cost" label={costRows[0].label} value={costRows[0].value}>
			<costs.default {app} task={d.id} part="all" onshow={showInText} />
		</DetailSection>
	{/if}
{/snippet}
{#snippet statusRow(place: 'main' | 'section')}
	<LazyMount
		when
		load={loadStatus}
		props={{ kind: 'row', app, task: d.id, place, onshow: showInText }}
	/>
{/snippet}
{#snippet id()}
	<p class="id"><span class="k">{S.field.id}</span> <code>{d.id}</code></p>
{/snippet}
{#snippet text()}
	{@render id()}
	{@render source()}
{/snippet}
{#snippet source()}
	<div class="source" class:lines={ctx.short}>
		<button type="button" class="button" onclick={() => (app.inspector.source = d.id)}>
			{S.showSource}
		</button>
		<button type="button" class="button" onclick={() => showInText(d.sym.decl.header)}>
			{S.showInText}
		</button>
		{#if !app.readOnly && d.declaration === null}
			<button
				type="button"
				class="button"
				onclick={() => (app.inspector.moving = { kind: 'task', id: d.id })}
			>
				{S.moveToFile}
			</button>
		{/if}
	</div>
{/snippet}

<style>
	.task {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	section {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding-block-start: var(--space-3);
		border-block-start: 1px solid var(--color-border);
	}
	h3 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.who {
		display: grid;
		gap: var(--space-2);
	}
	.parents {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	/* In line with the name above it (Field.svelte, `data-beside`). */
	.id {
		display: grid;
		grid-template-columns: var(--beside) minmax(0, 1fr);
		column-gap: var(--space-3);
		align-items: baseline;
		margin: 0;
		font-size: var(--text-sm);
	}
	.id .k {
		color: var(--color-text-muted);
	}
	code {
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	/* One list: the health row's own line is the one between it and the rows. */
	.list {
		border-block-start: 1px solid var(--color-border);
	}
	.list > :global(.rows) {
		border-block-start: 0;
	}
	.notice {
		margin: 0;
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
	}
	.source {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}
	/* In the side panel: words, as its other actions. */
	.source:not(.lines) {
		display: grid;
		justify-items: start;
		gap: 0;
	}
	.source:not(.lines) .button {
		padding-inline: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font-weight: 600;
	}
	.source:not(.lines) .button:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	/* In the sheet: one list with the settings above, not a group of buttons. */
	.source.lines {
		display: grid;
		gap: 0;
		padding: 0;
		border-block-start: 1px solid var(--color-border);
	}
	.source.lines .button {
		min-block-size: 3rem;
		padding-inline: 0;
		border: 0;
		border-block-end: 1px solid var(--color-border);
		border-radius: 0;
		background: transparent;
		font-size: inherit;
		text-align: start;
	}
	.button {
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.button:hover {
		background: var(--color-row-hover);
	}
	.button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
