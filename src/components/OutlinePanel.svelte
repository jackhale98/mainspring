<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- The outline: the task tree above the resource tree (not on the phone's Plan tab, where People has
     the people: user, 2026-11-18), and the line about where the plan is kept. -->
<script lang="ts">
	import type { AddMode } from '../lib/gantt/add-task';
	import type { TreeGeometry } from './plan-drag.svelte';
	import type { FilterView } from '../lib/gantt/filter';
	import type { AppState } from '../lib/state/app.svelte';
	import { strings } from '../lib/strings';
	import type { OutlineNode, OutlineView } from '../lib/state/outline';
	import AddTaskMenu from './gantt/AddTaskMenu.svelte';
	import type { RowFacts } from '../lib/state/outline-facts';
	import EmptyState from './app/EmptyState.svelte';
	import OutlineTree from './OutlineTree.svelte';

	interface Props {
		app: AppState;
		/** Heading level offset: the panel sits under an h1 and, on phones, a tab panel. */
		showTitle?: boolean;
		/** What the two trees keep across an unmount (a phone's Plan tab). */
		views?: { tasks: OutlineView; resources?: OutlineView };
		/** The resource tree under the tasks (the outline drawer and sidebar; the phone's Plan tab has none). */
		showResources?: boolean;
		/** The Add task (+) control in the tasks' header: the phone's Plan tab (ADR-0013). */
		add?:
			| {
					hasSelection: boolean;
					canSubtask: boolean;
					onadd: (mode: AddMode, name: string) => Promise<string | null>;
			  }
			| undefined;
		/** The empty state's pointer to Text (the phone's Plan tab: the editor is another tab). */
		ontext?: (() => void) | undefined;
		/**
		 * The phone's Plan tab: a tap on a task only selects it (so the + menu can add after it or
		 * under it) and the selected row has "Show in text". Resources keep revealing on a tap.
		 */
		selectOnly?: boolean;
		/** The Plan tab: opens the details of the selected task (its bar of actions, PlanActions.svelte). */
		ondetails?: (() => void) | undefined;
	}
	let {
		app,
		showTitle = true,
		views,
		showResources = true,
		add,
		ontext,
		selectOnly = false,
		ondetails,
	}: Props = $props();

	// The rows' second line and the selected row's actions (the Plan tab) load with the tab: a first
	// load has none of them.
	const fetchPlanTab = () =>
		Promise.all([
			import('../lib/state/outline-facts'),
			import('./PlanActions.svelte'),
			import('./PlanAddTask.svelte'),
			import('./PlanFilter.svelte'),
			import('./plan-drag.svelte'),
			import('./gantt/RowDropMarks.svelte'),
		]).then(([facts, actions, form, filter, drag, marks]) => ({
			rowFacts: facts.rowFacts,
			PlanActions: actions.default,
			PlanAddTask: form.default,
			PlanFilter: filter.default,
			drag: {
				make: (g: TreeGeometry) => drag.planDrag(app, g),
				Marks: marks.default,
			},
		}));
	let lazy = $state.raw<Awaited<ReturnType<typeof fetchPlanTab>> | null>(null);
	$effect(() => {
		if (!selectOnly || lazy) return;
		// A failed fetch leaves the names, as before; the next visit to the tab asks again.
		fetchPlanTab().then(
			(m) => (lazy = m),
			() => undefined,
		);
	});
	/** What the filter keeps (the Plan tab, T31); null: the whole tree. */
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
	// The form of a selected task that went away has no place.
	$effect(() => {
		if (adding === 'subtask' && beside === null) adding = null;
	});
	const facts = $derived<((id: string) => RowFacts) | null>(
		lazy ? lazy.rowFacts(app.run?.lastGood?.result ?? null, app.index) : null,
	);
</script>

{#snippet taskActions(node: OutlineNode, stop: boolean, labelId: string)}
	{#if lazy && adding}
		{@render form(node)}
	{:else if lazy && ondetails}
		<lazy.PlanActions {app} {node} {stop} {labelId} {ondetails} />
	{/if}
{/snippet}

{#snippet form(node: OutlineNode | null)}
	{#if lazy && adding}
		<lazy.PlanAddTask
			mode={adding}
			beside={node && (node.name ?? node.localId)}
			onadd={addNamed}
			onclose={() => (adding = null)}
		/>
	{/if}
{/snippet}

<div class="panel">
	{#if showTitle}<h2 class="title">{strings.outline.title}</h2>{/if}
	<!-- An open details sheet covers the list's end: room to scroll the last row above it. -->
	<section
		class="tasks"
		aria-labelledby="outline-tasks"
		style:--tree-inset={ondetails ? `${app.inspector.sheetHeight}px` : undefined}
	>
		{#if add}
			<div class="head">
				<h3 id="outline-tasks">{strings.outline.tasks}</h3>
				<div class="tools">
					{#if lazy && !app.emptyPlan}<lazy.PlanFilter {app} bind:view={filtered} />{/if}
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
					<button type="button" class="link" onclick={() => app.ganttFilter.clear()}
						>{F.clear}</button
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
				onselect={(n) => (selectOnly ? app.selectTask(n.key) : app.revealNode(n))}
				onreveal={selectOnly ? (n) => app.revealNode(n) : undefined}
				selected={selectOnly ? app.selectedTask : undefined}
				facts={selectOnly ? facts : undefined}
				actions={ondetails && lazy && !app.readOnly ? taskActions : undefined}
				drag={ondetails && lazy && !app.readOnly && !filtered ? lazy.drag : undefined}
				view={views?.tasks}
				problems={(id) => app.health.byTask.get(id)?.length ?? 0}
			/>
			{#if beside === null}{@render form(null)}{/if}
		{/if}
	</section>
	{#if showResources}
		<section class="resources" aria-labelledby="outline-resources">
			<h3 id="outline-resources">{strings.outline.resources}</h3>
			<OutlineTree
				label={strings.outline.resources}
				nodes={app.outline.resources}
				collapsed={app.collapsed}
				errors={app.errors}
				emptyText={strings.outline.noResources}
				ontoggle={(k) => app.toggleNode(k)}
				onselect={(n) => app.revealNode(n)}
				view={views?.resources}
			/>
		</section>
	{/if}
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		min-block-size: 0;
		block-size: 100%;
	}
	.title {
		margin: 0;
		padding: var(--space-4) var(--space-4) 0;
		font-family: var(--font-display);
		font-size: var(--text-lg);
		font-weight: 400;
	}
	section {
		display: flex;
		flex-direction: column;
		min-block-size: 0;
	}
	/* The filter's panel is a sheet at the foot of this list on a phone (FilterPanel.svelte). */
	.tasks {
		position: relative;
		flex: 1 1 0;
	}
	.resources {
		flex: 0 1 38%;
		border-block-start: 1px solid var(--color-border);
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
		justify-content: space-between;
		padding-inline-end: var(--space-3);
		padding-block: var(--space-2);
	}
</style>
