<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- The outline of a desktop's Text mode and of the drawer: the task tree above the resource tree. A
     press shows the declaration in the editor. The phone's Plan tab is PlanTab.svelte. -->
<script lang="ts">
	import type { AppState } from '../lib/state/app.svelte';
	import { strings } from '../lib/strings';
	import OutlineTree from './OutlineTree.svelte';

	/** `showTitle`: the drawer has a title of its own. */
	let { app, showTitle = true }: { app: AppState; showTitle?: boolean } = $props();
</script>

<div class="panel">
	{#if showTitle}<h2 class="title">{strings.outline.title}</h2>{/if}
	<section class="tasks" aria-labelledby="outline-tasks">
		<h3 id="outline-tasks">{strings.outline.tasks}</h3>
		<OutlineTree
			label={strings.outline.tasks}
			nodes={app.outline.tasks}
			collapsed={app.collapsed}
			errors={app.errors}
			emptyText={strings.outline.noTasks}
			ontoggle={(k) => app.toggleNode(k)}
			onselect={(n) => app.revealNode(n)}
			problems={(id) => app.health.byTask.get(id)?.length ?? 0}
		/>
	</section>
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
		/>
	</section>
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
</style>
