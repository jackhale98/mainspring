<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The project settings of a phone (phase-2.md 9.3 "Project sheet"; phase-4.md 47): a bottom sheet with
	the plan's name and short rows that open in place (ShortRows.svelte, lib/inspector/project-rows.ts),
	as a task's details. A desktop and a tablet have them in Settings (SettingsPanel.svelte).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import type { ProjectRow } from '../../lib/inspector/project-rows';
	import { scenariosStrings as X } from '../../lib/strings-scenarios';
	import { projectSheetStrings as P } from '../../lib/strings-project-sheet';
	import Sheet from '../Sheet.svelte';
	import { getInspector } from './context';
	import { ProjectFrame } from './project-frame.svelte';
	import ProjectEditor from './ProjectEditor.svelte';
	import ProjectOff from './ProjectOff.svelte';
	import DetailRow from './DetailRow.svelte';
	import SetBaseline from '../scenarios/SetBaseline.svelte';
	import ShortRows from './ShortRows.svelte';

	const { app } = getInspector();
	const frame = new ProjectFrame(app);
	const open = $derived(app.inspector.projectOpen);

	// Each opening starts with all rows closed, and with the move preference as it is stored now.
	const opened = new SvelteSet<ProjectRow>();
	const added = new SvelteSet<ProjectRow>();
	let baseline = $state(false);
	$effect(() => {
		if (open) {
			frame.load();
			if (untrack(() => app.inspector.settingsRow) === 'set-baseline') {
				baseline = true;
				app.inspector.settingsRow = null;
			}
			return;
		}
		opened.clear();
		added.clear();
		baseline = false;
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
		<DetailRow
			label={X.baseline}
			value={app.scenarios.list.length > 1 ? X.isSet : X.notSet}
			muted
			name="baseline"
			open={baseline}
			onopen={(on) => (baseline = on)}
		>
			<SetBaseline {app} ondone={() => (app.inspector.projectOpen = false)} />
		</DetailRow>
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
