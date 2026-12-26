<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The phone's Plan tab: the task tree with when, how big and how far along (outline-facts.ts), the
	selected task's actions under it (PlanActions.svelte), its grip (plan-drag.svelte.ts), the filter
	(PlanFilter.svelte) and Add task in place (PlanAddTask.svelte). People have their own tab (user,
	2026-11-18). A tap on a task only selects it, so that + can add after it or under it, and another tap
	lets it go and closes what was under it (user, 2026-12-26); "Show in text" is the selected row's own button. A lazy chunk, with everything the tab uses: a first load has none
	of it, and a desktop never fetches it.
-->
<script lang="ts">
	import type { AddMode } from '../lib/gantt/add-task';
	import type { FilterView } from '../lib/gantt/filter';
	import type { AppState } from '../lib/state/app.svelte';
	import type { OutlineNode, OutlineView } from '../lib/state/outline';
	import { rowFacts } from '../lib/state/outline-facts';
	import { strings } from '../lib/strings';
	import LazyMount from './app/LazyMount.svelte';
	import { loadStatus } from './status/status-load';
	import { loadPlanDate } from './freeze/load';
	import AddTaskMenu from './gantt/AddTaskMenu.svelte';
	import RowDropMarks from './gantt/RowDropMarks.svelte';
	import EmptyState from './app/EmptyState.svelte';
	import OutlineTree from './OutlineTree.svelte';
	import PlanActions from './PlanActions.svelte';
	import PlanAddTask from './PlanAddTask.svelte';
	import PlanFilter from './PlanFilter.svelte';
	import { planDrag, type TreeGeometry } from './plan-drag.svelte';

	interface Props {
		app: AppState;
		/** What the tree keeps while another tab shows. */
		view: OutlineView;
		/** The Add task (+) control in the header (ADR-0013); undefined: read only. */
		add:
			| {
					hasSelection: boolean;
					canSubtask: boolean;
					onadd: (mode: AddMode, name: string) => Promise<string | null>;
			  }
			| undefined;
		/** The empty state's pointer to Text (the editor is another tab). */
		ontext: () => void;
		/** Opens the details of the selected task. */
		ondetails: () => void;
	}
	let { app, view, add, ontext, ondetails }: Props = $props();

	const drag = { make: (g: TreeGeometry) => planDrag(app, g), Marks: RowDropMarks };

	/** What the filter keeps (T31); null: the whole tree. */
	let filtered = $state.raw<FilterView | null>(null);
	const F = strings.gantt.filter;
	const filterNote = $derived.by(() => {
		if (!filtered) return '';
		const { person, flag } = app.ganttFilter;
		const name = person === null ? null : (app.index?.resources.get(person)?.name ?? person);
		return F.note(F.summary(name, flag), filtered.matched.size);
	});
	/** The name of a new task is being typed (T38): where it goes. */
	let adding = $state<AddMode | null>(null);
	const beside = $derived(
		app.selectedTask === null ? null : (app.outline.byKey.get(app.selectedTask) ?? null),
	);
	async function addNamed(mode: AddMode, name: string): Promise<string | null> {
		const key = (await add?.onadd(mode, name)) ?? null;
		// A filter would hide the task that was just added.
		if (key !== null) app.ganttFilter.clear();
		// The next one goes after the one just added, a subtask's sibling too.
		if (key !== null) adding = 'after';
		return key;
	}
	/** A tap on a task opens its actions under it; on the open one it closes them, and its details. */
	function pick(node: OutlineNode): void {
		if (node.key !== app.selectedTask) return app.selectTask(node.key);
		// The name being typed under it would be lost: that form has its own Cancel.
		if (adding) return;
		app.inspector.hide();
		app.selection.clear();
	}
	// The form of a selected task that went away has no place.
	$effect(() => {
		if (adding === 'subtask' && beside === null) adding = null;
	});
	const facts = $derived(rowFacts(app.run?.lastGood?.result ?? null, app.index));
	/** The status notes of the schedule, for the marks of the tasks above the lowest level. */
	const journal = $derived(app.run?.lastGood?.result.journal);
</script>

{#snippet statusMark(id: string)}
	{#if journal?.alerts[id]}
		<LazyMount when load={loadStatus} props={{ kind: 'mark', journal, task: id }} />
	{/if}
{/snippet}

{#snippet taskActions(node: OutlineNode, stop: boolean, labelId: string)}
	{#if adding}
		{@render form(node)}
	{:else}
		<PlanActions {app} {node} {stop} {labelId} {ondetails} />
	{/if}
{/snippet}

{#snippet form(node: OutlineNode | null)}
	{#if adding}
		<PlanAddTask
			mode={adding}
			beside={node && (node.name ?? node.localId)}
			onadd={addNamed}
			onclose={() => (adding = null)}
		/>
	{/if}
{/snippet}

<!-- An open details sheet covers the list's end: room to scroll the last row above it. -->
<section aria-labelledby="outline-tasks" style:--tree-inset="{app.inspector.sheetHeight}px">
	{#if add}
		<div class="head">
			<h3 id="outline-tasks">{strings.outline.tasks}</h3>
			<div class="date">
				<LazyMount when={!app.emptyPlan} load={loadPlanDate} props={{ app }} />
			</div>
			<div class="tools">
				{#if !app.emptyPlan}<PlanFilter {app} bind:view={filtered} />{/if}
				<AddTaskMenu
					hasSelection={add.hasSelection}
					canSubtask={add.canSubtask}
					onadd={(mode) => void (adding = mode)}
					align="end"
				/>
			</div>
		</div>
		<div class="filter-line">
			<p class="filter-note" role="status" data-testid="plan-filter-note">
				{filterNote}
			</p>
			{#if filtered}
				<button type="button" class="link" onclick={() => app.ganttFilter.clear()}>{F.clear}</button
				>
			{/if}
		</div>
	{:else}
		<h3 id="outline-tasks">{strings.outline.tasks}</h3>
	{/if}
	{#if add && app.emptyPlan}
		{#if adding}{@render form(null)}{:else}
			<EmptyState {app} onadd={() => void (adding = 'after')} {ontext} />
		{/if}
	{:else}
		<OutlineTree
			label={strings.outline.tasks}
			nodes={filtered?.nodes ?? app.outline.tasks}
			collapsed={filtered ? app.ganttFilter.collapsed : app.collapsed}
			errors={app.errors}
			emptyText={filtered ? F.empty : strings.outline.noTasks}
			ontoggle={(k) => (filtered ? app.ganttFilter.toggle(k) : app.toggleNode(k))}
			onselect={pick}
			onreveal={(n) => app.revealNode(n)}
			selected={app.selectedTask}
			{facts}
			actions={app.readOnly ? undefined : taskActions}
			drag={app.readOnly || filtered ? undefined : drag}
			{view}
			mark={statusMark}
			problems={(id) => app.health.byTask.get(id)?.length ?? 0}
		/>
		{#if beside === null}{@render form(null)}{/if}
	{/if}
</section>

<style>
	/* The filter's panel is a sheet at the foot of this list on a phone (FilterPanel.svelte). */
	section {
		position: relative;
		display: flex;
		flex-direction: column;
		min-block-size: 0;
		block-size: 100%;
	}
	h3 {
		margin: 0;
		padding: var(--space-3) var(--space-4) var(--space-1);
		color: var(--color-text-faint);
		font-size: 10.5px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.tools {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}
	.filter-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding-inline: var(--space-4);
	}
	.filter-note {
		min-inline-size: 0;
		margin: 0;
		overflow: hidden;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.link {
		flex: none;
		min-block-size: var(--size-tap);
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding-inline-end: var(--space-3);
		padding-block: var(--space-2);
	}
	/* The status date takes what is left of the row, and sits by the tools. */
	.date {
		display: flex;
		flex: 1;
		justify-content: flex-end;
		min-inline-size: 0;
		padding-inline-end: var(--space-2);
	}
</style>
