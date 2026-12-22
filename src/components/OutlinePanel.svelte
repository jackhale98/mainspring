<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- The outline: the task tree above the resource tree (not on the phone's Plan tab, where People has
     the people: user, 2026-11-18), and the line about where the plan is kept. -->
<script lang="ts">
	import type { AddMode } from '../lib/gantt/add-task';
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
					onadd: (mode: AddMode) => Promise<unknown> | void;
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
		Promise.all([import('../lib/state/outline-facts'), import('./PlanActions.svelte')]).then(
			([facts, actions]) => ({ rowFacts: facts.rowFacts, PlanActions: actions.default }),
		);
	let lazy = $state.raw<Awaited<ReturnType<typeof fetchPlanTab>> | null>(null);
	$effect(() => {
		if (!selectOnly || lazy) return;
		// A failed fetch leaves the names, as before; the next visit to the tab asks again.
		fetchPlanTab().then(
			(m) => (lazy = m),
			() => undefined,
		);
	});
	const facts = $derived<((id: string) => RowFacts) | null>(
		lazy ? lazy.rowFacts(app.run?.lastGood?.result ?? null, app.index) : null,
	);
</script>

{#snippet taskActions(node: OutlineNode, stop: boolean, labelId: string)}
	{#if lazy && ondetails}
		<lazy.PlanActions {app} {node} {stop} {labelId} {ondetails} />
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
				<AddTaskMenu {...add} align="end" />
			</div>
		{:else}
			<h3 id="outline-tasks">{strings.outline.tasks}</h3>
		{/if}
		{#if add && app.emptyPlan}
			<EmptyState {app} onadd={() => add.onadd('after')} {ontext} />
		{:else}
			<OutlineTree
				label={strings.outline.tasks}
				nodes={app.outline.tasks}
				collapsed={app.collapsed}
				errors={app.errors}
				emptyText={strings.outline.noTasks}
				ontoggle={(k) => app.toggleNode(k)}
				onselect={(n) => (selectOnly ? app.selectTask(n.key) : app.revealNode(n))}
				onreveal={selectOnly ? (n) => app.revealNode(n) : undefined}
				selected={selectOnly ? app.selectedTask : undefined}
				facts={selectOnly ? facts : undefined}
				actions={ondetails && lazy && !app.readOnly ? taskActions : undefined}
				view={views?.tasks}
			/>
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
	.tasks {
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
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding-inline-end: var(--space-3);
		padding-block: var(--space-2);
	}
</style>
