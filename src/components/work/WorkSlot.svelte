<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Where the Work view sits, and the door to its lazy chunk (phase-5.md, release 1): only what must be
	on screen before the chunk is there (the bar with the view switcher on a desktop and a tablet) and
	the loading and failure states. WorkView.svelte is imported when this first mounts, and the owner
	keeps it mounted, as the People views are (people/PeopleSlot.svelte).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { strings } from '../../lib/strings';
	import { LazyModule } from '../people/lazy.svelte';
	import ViewBar from '../people/ViewBar.svelte';
	import ViewFailed from '../people/ViewFailed.svelte';

	interface Props {
		app: AppState;
		/** The phone's Work tab: its segments are a row of the view, else they are in the bar. */
		phone: boolean;
		/** On screen now (kept mounted while it is not). */
		active: boolean;
		/** Opens the details of the selected task. */
		ondetails: (() => void) | undefined;
		lead?: Snippet | undefined;
	}
	let { app, phone, active, ondetails, lead }: Props = $props();
	const view = new LazyModule(() => import('./WorkView.svelte'));
	view.load();
	let bar = $state.raw<Snippet | null>(null);
</script>

<div class="work" data-testid="work-slot">
	{#if lead}
		<ViewBar>
			{@render lead()}
			{#if bar}{@render bar()}{/if}
		</ViewBar>
	{/if}
	<div class="area">
		{#if view.module}
			{@const View = view.module.default}
			<View {app} {phone} {active} {ondetails} setBar={(b: Snippet | null) => (bar = b)} />
		{:else if view.failed}
			<ViewFailed lazy={view} reload={() => app.reloadPage()} testid="work-failed" />
		{:else}
			<p class="message" role="status">{strings.topBar.loading}</p>
		{/if}
	</div>
</div>

<style>
	.work {
		display: flex;
		flex-direction: column;
		block-size: 100%;
		min-block-size: 0;
		background: var(--color-gantt-surface);
	}
	.area {
		flex: 1 1 0;
		min-block-size: 0;
	}
	.message {
		margin: 0;
		padding: var(--space-6) var(--gutter);
		color: var(--color-text-muted);
		text-align: center;
	}
</style>
