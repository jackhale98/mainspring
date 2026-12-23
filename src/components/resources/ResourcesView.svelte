<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Resources view (phase-3.md 9.1, 9.2; ADR-0025 #5), one chunk with three uses:
	- the desktop and tablet's People view: one table of the people with their lanes on the same rows
	  (Lanes.svelte, which holds the table, the divider and the one scroll container);
	- the phone's Lanes segment (`phone`): the lanes alone, with their own column of names;
	- the phone's Team segment (`team`): the table alone, filling the People tab. A first tap on a
	  person selects them and a second opens their details in the bottom sheet, as a task's.

	The lanes are their own chunk, fetched when they are shown (the Team segment never fetches them),
	and keep their toolbar in the People bar (`setBar`). When that chunk cannot be fetched on a desktop,
	the table stands alone beside the message, so people can still be added and changed. Selecting a
	person selects them for the whole app, so the details open in the side panel (or the bottom sheet)
	and the text shows their declaration.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { strings } from '../../lib/strings';
	import { LazyModule } from '../people/lazy.svelte';
	import ViewFailed from '../people/ViewFailed.svelte';
	import ResourceTable from './ResourceTable.svelte';

	interface Props {
		app: AppState;
		/** A phone: the lanes alone (Lanes segment), or the table alone with `team` (Team segment). */
		phone?: boolean;
		/** The phone's Team segment: the table alone. */
		team?: boolean;
		/** This is the view on screen (it stays mounted while another People view shows). */
		active?: boolean;
		/** Puts the lanes' toolbar in the People bar (a desktop and a tablet). */
		setBar?: (bar: Snippet | null) => void;
	}
	let {
		app,
		phone = false,
		team = false,
		active = true,
		setBar = () => undefined,
	}: Props = $props();

	const lanes = new LazyModule(() => import('./Lanes.svelte'));
	$effect(() => {
		if (!team) lanes.load();
	});
</script>

<div class="resources" class:phone class:team hidden={!active} data-testid="resources-view">
	{#if team}
		<div class="whole" data-testid="team-view"><ResourceTable {app} phone /></div>
	{:else if lanes.module}
		{@const Lanes = lanes.module.default}
		<div class="whole"><Lanes {app} {phone} {active} {setBar} /></div>
	{:else if lanes.failed}
		{#if !phone}<div class="whole"><ResourceTable {app} /></div>{/if}
		<div class="whole">
			<ViewFailed lazy={lanes} reload={() => app.reloadPage()} testid="lanes-failed" />
		</div>
	{:else}
		<p class="whole message" role="status">{strings.people.loading}</p>
	{/if}
</div>

<style>
	.resources {
		display: flex;
		block-size: 100%;
		min-block-size: 0;
		min-inline-size: 0;
		background: var(--color-gantt-surface);
	}
	/* Not the view on screen (the Lanes segment's copy, kept mounted, while the Team segment shows):
	   it takes no room in the People area, or the table after it would start part way down. */
	.resources[hidden] {
		display: none;
	}
	.whole {
		flex: 1 1 0;
		min-inline-size: 0;
		min-block-size: 0;
	}
	.message {
		margin: 0;
		padding: var(--space-6) var(--gutter);
		color: var(--color-text-muted);
		text-align: center;
	}
</style>
