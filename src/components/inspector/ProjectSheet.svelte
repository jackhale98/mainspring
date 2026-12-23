<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The project settings of a phone (phase-2.md 9.3 "Project sheet"; phase-4.md 47): a bottom sheet with
	the plan's name and short rows that open in place (ShortRows.svelte, lib/inspector/project-rows.ts),
	as a task's details. A desktop and a tablet have them in Settings (SettingsPanel.svelte).
-->
<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import type { ProjectRow } from '../../lib/inspector/project-rows';
	import { projectSheetStrings as P } from '../../lib/strings-project-sheet';
	import Sheet from '../Sheet.svelte';
	import { getInspector } from './context';
	import { ProjectFrame } from './project-frame.svelte';
	import ProjectEditor from './ProjectEditor.svelte';
	import ProjectOff from './ProjectOff.svelte';
	import ShortRows from './ShortRows.svelte';

	const { app } = getInspector();
	const frame = new ProjectFrame(app);
	const open = $derived(app.inspector.projectOpen);

	// Each opening starts with all rows closed, and with the move preference as it is stored now.
	const opened = new SvelteSet<ProjectRow>();
	const added = new SvelteSet<ProjectRow>();
	$effect(() => {
		if (open) {
			frame.load();
			return;
		}
		opened.clear();
		added.clear();
	});
</script>

<Sheet
	{open}
	side="bottom"
	title={P.title}
	testid="project-settings"
	onclose={() => (app.inspector.projectOpen = false)}
>
	<ProjectOff {frame} />
	{#if frame.rows === null}
		<ProjectEditor key="move" {frame} named />
	{:else}
		<div class="who" data-beside="sheet"><ProjectEditor key="name" {frame} /></div>
		<ShortRows rows={frame.rows} open={opened} {added}>
			{#snippet editor(key: ProjectRow)}<ProjectEditor {key} {frame} />{/snippet}
		</ShortRows>
	{/if}
</Sheet>

<style>
	.who {
		margin-block-end: var(--space-3);
	}
</style>
