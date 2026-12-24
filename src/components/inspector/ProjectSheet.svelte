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
	import ManageList from '../scenarios/ManageList.svelte';
	import LazyMount from '../app/LazyMount.svelte';
	import { loadSetting } from '../costs/load.svelte';
	import ShortRows from './ShortRows.svelte';

	const { app, showInText } = getInspector();
	const frame = new ProjectFrame(app);
	const open = $derived(app.inspector.projectOpen);

	// Each opening starts with all rows closed, and with the move preference as it is stored now.
	const opened = new SvelteSet<ProjectRow>();
	const added = new SvelteSet<ProjectRow>();
	const managed = new SvelteSet<'set-baseline' | 'set-scenarios'>();
	let costs = $state(false);
	$effect(() => {
		if (open) {
			frame.load();
			const row = untrack(() => app.inspector.settingsRow);
			if (row === 'set-baseline' || row === 'set-scenarios') {
				managed.add(row);
				app.inspector.settingsRow = null;
			} else if (row === 'set-costs') {
				costs = true;
				app.inspector.settingsRow = null;
			}
			return;
		}
		opened.clear();
		added.clear();
		managed.clear();
		costs = false;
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
		{#snippet manage(row: 'set-baseline' | 'set-scenarios', label: string, n: number)}
			<DetailRow
				{label}
				value={X.count(n)}
				muted
				name={row.slice('set-'.length)}
				open={managed.has(row)}
				onopen={(on) => (on ? managed.add(row) : managed.delete(row))}
			>
				<ManageList {app} kind={row === 'set-baseline' ? 'baseline' : 'scenario'} />
			</DetailRow>
		{/snippet}
		{@render manage('set-baseline', X.baselines, app.scenarios.baselines.length)}
		{@render manage('set-scenarios', X.scenarios, app.index?.scenarios.length ?? 0)}
		<LazyMount
			load={loadSetting}
			when={open}
			props={{
				app,
				place: 'sheet',
				open: costs,
				onopen: (on: boolean) => (costs = on),
				onshow: showInText,
			}}
		/>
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
