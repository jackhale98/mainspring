<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Sync panel (phase-4.md 11.1; T14), the lazy chunk behind the status control: a popover beside
	the control on a desktop and a tablet (the shared Popover, anchored to the control's button by its
	`popovertarget`), the shared bottom Sheet at half height on a tablet and a phone (phase-4.md 11.1). The content is
	SyncPanelBody.svelte in both. `panel` is shared with the control: `open` is the sheet's state or
	the popover's first opening (the control asked for the chunk and the popover opens as it mounts),
	and `ready` tells the control that the declarative `popovertarget` has a popover to toggle now.
	While the body shows a list of its own (branches, past versions: T42) the one header names that list
	and has the way back.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { Detent } from '../../lib/inspector/detent';
	import type { AppState } from '../../lib/state/app.svelte';
	import { syncStrings } from '../../lib/strings-sync';
	import Icon from '../Icon.svelte';
	import Sheet from '../Sheet.svelte';
	import Popover from '../ui/Popover.svelte';
	import SyncPanelBody from './SyncPanelBody.svelte';

	interface Props {
		app: AppState;
		/** A bottom sheet: the layout is a tablet or a phone, not a desktop. */
		sheet: boolean;
		/** The popover's id: the control's `popovertarget`. */
		id: string;
		panel: { open: boolean; ready: boolean };
	}
	let { app, sheet, id, panel }: Props = $props();

	let list = $state<'branches' | 'versions' | null>(null);
	let backButton: HTMLButtonElement | undefined = $state();
	const title = $derived(list ? syncStrings.lists[list] : syncStrings.title);
	$effect(() => {
		if (list) backButton?.focus();
	});
	/** Back from a list: the focus returns to the row that opened it. */
	async function back(): Promise<void> {
		const row = `[data-testid="sync-panel"] [data-list="${list}"]`;
		list = null;
		await tick();
		document.querySelector<HTMLElement>(row)?.focus();
	}

	let detent = $state<Detent | undefined>('half');
	onMount(() => {
		panel.ready = true;
		return () => (panel.ready = false);
	});
</script>

{#snippet lead()}
	<button
		type="button"
		class="back"
		aria-label={syncStrings.back}
		title={syncStrings.back}
		bind:this={backButton}
		onclick={back}><Icon name="chevronLeft" size={18} /></button
	>
{/snippet}

{#if sheet}
	<Sheet
		open={panel.open}
		side="bottom"
		{title}
		lead={list ? lead : undefined}
		testid="sync-panel"
		{detent}
		ondetent={(d) => (detent = d)}
		onclose={() => (panel.open = false)}
	>
		<SyncPanelBody {app} bind:list open={panel.open} close={() => (panel.open = false)} />
	</Sheet>
{:else}
	<Popover
		{id}
		{title}
		lead={list ? lead : undefined}
		placement="anchor"
		align="end"
		width="22rem"
		testid="sync-panel"
		bind:open={panel.open}
	>
		<SyncPanelBody {app} bind:list open={panel.open} close={() => (panel.open = false)} />
	</Popover>
{/if}

<style>
	.back {
		display: grid;
		flex: none;
		place-items: center;
		min-block-size: var(--size-control);
		min-inline-size: var(--size-control);
		margin-inline-start: calc(-1 * var(--space-2));
		padding: 0;
		border: 0;
		border-radius: var(--radius-pill);
		background: none;
		color: var(--color-accent);
		cursor: pointer;
	}
	.back:hover {
		background: var(--color-row-hover);
	}
	.back:focus-visible {
		outline: 3px solid var(--color-focus);
	}
	@media (pointer: coarse) {
		.back {
			min-block-size: var(--size-tap);
			min-inline-size: var(--size-tap);
		}
	}
</style>
