<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The plan chooser (phase-4.md 7.2, 11.1; T15), the lazy chunk behind the plan chip: a popover
	beside the chip on a desktop (the shared Popover, placed by the chip's
	`popovertarget`), a full-height bottom Sheet on a tablet and a phone (user, 2026-11-30). The list is PlanChooserList.svelte in both.
	`panel` is shared with the chip: `open` is the sheet's state or the popover's first opening, and
	`ready` tells the chip that its declarative `popovertarget` has a popover to toggle now.

	It owns the hidden `<input type=file>`s ("Open files…", "Import folder…" with `webkitdirectory`, and
	"Import from Microsoft Project…"; a Project file among "Open files…" is imported too): they are in the page whether the chooser is open or not, so a file chosen
	after the chooser closed is still heard. A file button calls `runFileAction` (plan-chooser.ts)
	from its click handler, so the picker opens in the tap (no await before it, no `<select>`).
	Opening the chooser warms the chunks behind the buttons (`AppState.warmFiles`) and lists the plans
	kept here again. Choosing a plan, "New plan…" or a file button closes it; the focus then goes back
	to the chip (the popover's and the sheet's own return).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { Detent } from '../../lib/inspector/detent';
	import type { AppState } from '../../lib/state/app.svelte';
	import {
		capabilities,
		isProjectFile,
		runFileAction,
		type FileAction,
	} from '../../lib/state/plan-chooser';
	import { chooserStrings as C } from '../../lib/strings-chooser';
	import Sheet from '../Sheet.svelte';
	import Popover from '../ui/Popover.svelte';
	import PlanChooserList from './PlanChooserList.svelte';
	import { openCosts } from '../../lib/state/costs-actions';
	import { openReports } from '../../lib/state/reports-actions';

	interface Props {
		app: AppState;
		/** A bottom sheet: the layout is a tablet or a phone. */
		sheet: boolean;
		/** The popover's id: the chip's `popovertarget`. */
		id: string;
		panel: { open: boolean; ready: boolean };
		/** A phone: the chooser is also the plan's menu, with its Costs (ADR-0030). */
		phone?: boolean;
	}
	let { app, sheet, id, panel, phone = false }: Props = $props();

	const caps = capabilities();
	let detent = $state<Detent | undefined>('full');
	let files: HTMLInputElement | undefined = $state();
	let folder: HTMLInputElement | undefined = $state();
	let project: HTMLInputElement | undefined = $state();

	onMount(() => {
		panel.ready = true;
		if (folder) folder.webkitdirectory = true;
		return () => (panel.ready = false);
	});
	// Each time it opens: the chunks behind the buttons, and the plans kept here as they are now.
	$effect(() => {
		if (!panel.open) return;
		app.warmFiles();
		app.keeping.refresh();
	});

	/** A phone's finger: Export offers the share sheet. */
	const share = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

	function onplan(key: string): void {
		panel.open = false;
		if (key === app.planKey && !app.past) return;
		void (key.startsWith('ws:') ? app.openStored(key.slice(3)) : app.openSample(key));
	}
	/** A phone has no tab for Costs: the plan's menu leads there while costs are on. */
	const costs = $derived(
		phone && app.run?.lastGood?.result.costs
			? () => {
					panel.open = false;
					openCosts(app);
				}
			: undefined,
	);
	function reports(): void {
		panel.open = false;
		openReports(app);
	}
	function onnew(): void {
		panel.open = false;
		app.newPlanOpen = true;
	}
	/** Straight from the click: the picker is opened by the tap (module comment). */
	function onfile(action: FileAction): void {
		if (files && folder && project) runFileAction(app, action, { files, folder, project });
		panel.open = false;
	}
	function chosen(e: Event): void {
		const input = e.currentTarget as HTMLInputElement;
		const picked = [...(input.files ?? [])];
		input.value = '';
		const [first] = picked;
		if (first && picked.length === 1 && (input === project || isProjectFile(first.name)))
			app.importAsk = first;
		else if (first) void app.openFiles(picked);
	}
</script>

<input
	bind:this={files}
	type="file"
	multiple
	accept=".tjp,.tji,.xml,.mpp,.mpt"
	hidden
	tabindex="-1"
	aria-hidden="true"
	data-testid="plan-open-files-input"
	onchange={chosen}
/>
<input
	bind:this={folder}
	type="file"
	multiple
	hidden
	tabindex="-1"
	aria-hidden="true"
	data-testid="plan-import-folder-input"
	onchange={chosen}
/>
<input
	bind:this={project}
	type="file"
	accept=".xml,.mpp,.mpt,text/xml,application/xml"
	hidden
	tabindex="-1"
	aria-hidden="true"
	data-testid="plan-import-project-input"
	onchange={chosen}
/>

{#if sheet}
	<Sheet
		open={panel.open}
		side="bottom"
		title={C.title}
		testid="plan-chooser"
		{detent}
		ondetent={(d) => (detent = d)}
		onclose={() => (panel.open = false)}
	>
		<PlanChooserList
			{app}
			{caps}
			{share}
			{onplan}
			{onnew}
			{onfile}
			oncosts={costs}
			onreports={phone ? reports : undefined}
		/>
	</Sheet>
{:else}
	<Popover
		{id}
		title={C.title}
		dialog
		placement="anchor"
		align="start"
		width="24rem"
		testid="plan-chooser"
		bind:open={panel.open}
	>
		<PlanChooserList {app} {caps} {share} {onplan} {onnew} {onfile} />
	</Popover>
{/if}
