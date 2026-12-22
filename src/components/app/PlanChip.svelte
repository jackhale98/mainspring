<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The plan chip (ADR-0009; phase-4.md 11.1; T15): the open plan's name on a pill with a file icon and
	a chevron, a real button that opens the plan chooser. The chooser (PlanChooser.svelte) is a lazy
	chunk, as the Sync panel is: a popover beside the chip on a desktop, a full-height
	bottom sheet on a tablet and a phone (`sheet`; user, 2026-11-30). Until the chunk is loaded the button has no popover to toggle,
	so the first press asks for it; once it is there, the declarative `popovertarget` toggles it (a
	script that also opened it would close it again in the same press). The list, "New plan…", the
	file buttons and the keyboard are the chooser's.
	`title` is the phone header's form: the name on the canvas, across the screen and up to two lines, and
	the chevron drawn as a small button. The whole row is the button, so it is easy to hit.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { strings } from '../../lib/strings';
	import Icon from '../Icon.svelte';
	import LazyMount from './LazyMount.svelte';

	interface Props {
		app: AppState;
		/** The phone's form: the name across the screen, with a small switch button. */
		title?: boolean;
		/** The chooser is a bottom sheet (a tablet or a phone), not a popover. */
		sheet?: boolean;
	}
	let { app, title = false, sheet = false }: Props = $props();

	const id = $props.id();
	const popoverId = `plan-chooser-${id}`;
	/** Shared with the chooser: it opens on the first press and tells when it is mounted. */
	const panel = $state({ open: false, ready: false });
	let asked = $state(false);

	function press(): void {
		if (sheet || !panel.ready) {
			panel.open = true;
			asked = true;
		}
	}
</script>

<button
	type="button"
	class="chip"
	class:title
	data-testid="plan-chip"
	aria-label={strings.topBar.plan(app.planLabel)}
	aria-haspopup="dialog"
	aria-expanded={panel.open}
	popovertarget={sheet ? undefined : popoverId}
	onclick={press}
>
	{#if !title}<Icon name="file" size={15} />{/if}
	<span class="name" aria-hidden="true">{app.planLabel}</span>
	{#if title}
		<span class="switch"><Icon name="chevronDown" size={16} /></span>
	{:else}
		<Icon name="chevronDown" size={13} />
	{/if}
</button>
<LazyMount
	when={asked}
	load={() => import('./PlanChooser.svelte')}
	props={{ app, sheet, id: popoverId, panel }}
/>

<style>
	.chip {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-inline-size: 0;
		max-inline-size: 100%;
		min-block-size: var(--size-control);
		padding-block: 0;
		padding-inline: 12px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 500;
		text-align: start;
		cursor: pointer;
	}
	.chip :global(.icon) {
		flex: none;
		color: var(--color-text-muted);
	}
	.name {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chip:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.chip:hover {
		background: var(--color-row-hover);
	}
	/* The phone's header: the name on the canvas, small enough to read whole. Its padding reaches the
	   top of the screen, so the target is a full one while the row stays low. */
	.chip.title {
		display: flex;
		inline-size: 100%;
		padding: 8px 0 0;
		border: 0;
		background: transparent;
		box-shadow: none;
	}
	.chip.title .name {
		display: -webkit-box;
		flex: 1 1 auto;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		font-size: 15px;
		font-weight: 600;
		line-height: 1.15;
		overflow-wrap: anywhere;
		white-space: normal;
	}
	.switch {
		display: grid;
		flex: none;
		place-items: center;
		inline-size: 28px;
		block-size: 28px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}
	@media (pointer: coarse) {
		.chip {
			min-block-size: var(--size-tap);
		}
	}
</style>
