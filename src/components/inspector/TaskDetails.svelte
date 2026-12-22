<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The task inspector's body (phase-2.md 9.3; phase-4.md 39, T34): name and id, size, what the
	scheduler made of the task, people, dates, options, flags and links. On a desktop, a side panel
	with every field open and its name beside it. In the sheet of a phone or a tablet, short rows
	(DetailRow.svelte, lib/inspector/rows.ts): what matters first, then what the plan sets, each opened
	by a tap to the same editors, and "Add a setting" for the rest; so no setting is missing. It only draws what lib/inspector/task.ts read
	and sends what the person changes through the edit dispatcher; it never changes the schedule.
	A task declared with a macro is shown read-only with the way to its text.
-->
<script lang="ts">
	import type { GanttModel } from '../../lib/gantt/model';
	import type { LinkFact } from '../../lib/inspector/links';
	import type { TaskDetails } from '../../lib/inspector/task';
	import { inspectorStrings as S } from '../../lib/strings';
	import { SvelteSet } from 'svelte/reactivity';
	import { tick, untrack } from 'svelte';
	import { formatMinutes } from '../../lib/gantt/ticks';
	import { taskRows, type RowFact, type RowKey } from '../../lib/inspector/rows';
	import { detailStrings as D } from '../../lib/strings-details';
	import CommitInput from './CommitInput.svelte';
	import { getInspector } from './context';
	import DatesSection from './DatesSection.svelte';
	import DependencyList from './DependencyList.svelte';
	import DetailRow from './DetailRow.svelte';
	import Field from './Field.svelte';
	import FlagsField from './FlagsField.svelte';
	import OptionsSection from './OptionsSection.svelte';
	import PeopleSection from './PeopleSection.svelte';
	import ScheduleBlock from './ScheduleBlock.svelte';
	import SizeSection from './SizeSection.svelte';

	interface Props {
		d: TaskDetails;
		model: GanttModel;
		waitsFor: readonly LinkFact[];
		followedBy: readonly LinkFact[];
	}
	let { d, model, waitsFor, followedBy }: Props = $props();
	const ctx = getInspector();
	const { app, actions, showInText } = ctx;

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
	const rows = $derived(
		taskRows({
			d,
			waitsFor: waitsFor.map((l) => l.predName),
			followedBy: followedBy.map((l) => l.succName),
			dates,
			nameOf: (id) => app.index?.resources.get(id)?.name ?? id,
		}),
	);
	/** The rows that are open. A task with nobody's effort to book opens its size: it has a notice. */
	const open = new SvelteSet<RowKey>(untrack(() => (d.openEnded ? ['size' as const] : [])));
	/** The settings picked from "Add a setting": they stay while the task is selected, also when empty. */
	const added = new SvelteSet<RowKey>();
	/** What was set when the task was selected keeps its row when it is cleared, for the same reason. */
	$effect.pre(() => {
		for (const r of rows.other) if (!r.unset) untrack(() => added.add(r.key));
	});
	const shown = $derived([...rows.main, ...rows.other.filter((r) => !r.unset || added.has(r.key))]);
	const offers = $derived(rows.other.filter((r) => r.unset && !added.has(r.key)));
	let adding = $state(false);
	let body: HTMLDivElement | undefined = $state();

	async function add(key: RowKey): Promise<void> {
		added.add(key);
		open.add(key);
		adding = false;
		await tick();
		const row = body?.querySelector<HTMLElement>(`[data-detail="${key}"]`);
		row?.querySelector('summary')?.focus();
		row?.scrollIntoView({ block: 'nearest' });
	}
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

{#snippet editor(key: RowKey)}
	{#if key === 'size'}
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
	{:else}
		<OptionsSection {d} only={key} />
	{/if}
{/snippet}

{#snippet row(r: RowFact)}
	<DetailRow
		name={r.key}
		label={r.label}
		value={r.value}
		muted={r.unset}
		open={open.has(r.key)}
		onopen={(on) => void (on ? open.add(r.key) : open.delete(r.key))}
	>
		{@render editor(r.key)}
	</DetailRow>
{/snippet}

<div class="task" bind:this={body} data-beside={ctx.short ? undefined : ''}>
	{#if d.declaration}
		<p class="notice">{S.declarationTextOnly}</p>
	{/if}
	<div class="who" data-beside>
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
		<p class="id"><span class="k">{S.field.id}</span> <code>{d.id}</code></p>
	</div>

	{#if ctx.short && d.declaration === null}
		<div class="rows">
			{#each shown as r (r.key)}{@render row(r)}{/each}
			{#if offers.length > 0}
				<button
					type="button"
					class="line-button add"
					aria-expanded={adding}
					onclick={() => (adding = !adding)}
				>
					{adding ? D.addLess : D.add}
				</button>
				{#if adding}
					<ul class="offers">
						{#each offers as r (r.key)}
							<li>
								<button
									type="button"
									class="line-button"
									data-offer={r.key}
									onclick={() => void add(r.key)}
								>
									{r.label}
								</button>
							</li>
						{/each}
					</ul>
				{/if}
			{/if}
		</div>
	{:else}
		{#if d.declaration === null}
			<section aria-labelledby="{d.id}-size">
				<h3 id="{d.id}-size">{S.section.size}</h3>
				<SizeSection {d} />
			</section>
		{/if}

		<section aria-labelledby="{d.id}-schedule">
			<h3 id="{d.id}-schedule">{S.section.schedule}</h3>
			<ScheduleBlock {d} {model} />
		</section>

		{#if d.declaration === null}
			<section aria-labelledby="{d.id}-people">
				<h3 id="{d.id}-people">{S.section.people}</h3>
				<PeopleSection {d} />
			</section>
			<section aria-labelledby="{d.id}-dates">
				<h3 id="{d.id}-dates">{S.section.dates}</h3>
				<DatesSection {d} />
			</section>
			<section aria-labelledby="{d.id}-options">
				<h3 id="{d.id}-options">{S.section.options}</h3>
				<OptionsSection {d} />
			</section>
			<section aria-labelledby="{d.id}-flags">
				<h3 id="{d.id}-flags">{S.field.flags}</h3>
				<FlagsField {d} />
			</section>
			<section aria-labelledby="{d.id}-links">
				<h3 id="{d.id}-links">{S.section.links}</h3>
				<DependencyList task={d.id} {waitsFor} {followedBy} />
			</section>
		{/if}
	{/if}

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
</div>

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
	/* In line with the name above it (Field.svelte, `data-beside`). */
	.id {
		display: grid;
		grid-template-columns: 6.5rem minmax(0, 1fr);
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
	.rows,
	.offers {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.rows {
		border-block-start: 1px solid var(--color-border);
	}
	.line-button {
		inline-size: 100%;
		min-block-size: 3rem;
		padding: var(--space-2) 0;
		border: 0;
		border-block-end: 1px solid var(--color-border);
		background: transparent;
		color: var(--color-text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.line-button.add {
		color: var(--color-accent);
		font-weight: 600;
	}
	.offers .line-button {
		padding-inline-start: var(--space-4);
	}
	.line-button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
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
		padding-block-start: var(--space-3);
	}
	.task[data-beside] .source {
		border-block-start: 1px solid var(--color-border);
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
