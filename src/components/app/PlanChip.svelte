<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The plan chip (ADR-0009; phase-4.md 11.1; T15): the open plan's name on a pill with a file icon and
	a chevron, a real button that opens the plan chooser. The chooser (PlanChooser.svelte) is a lazy
	chunk, as the Sync panel is: a popover beside the chip on a desktop, a full-height
	bottom sheet on a tablet and a phone (`sheet`; user, 2026-11-30). Until the chunk is loaded the button has no popover to toggle,
	so the first press asks for it; once it is there, the declarative `popovertarget` toggles it (a
	script that also opened it would close it again in the same press). The list, "New plan…", the
	file buttons and the keyboard are the chooser's.
	`title` style puts the name in the serif display face for the phone header.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { strings } from '../../lib/strings';
	import Icon from '../Icon.svelte';
	import LazyMount from './LazyMount.svelte';

	interface Props {
		app: AppState;
		/** The phone's form: the name as a serif title, with a subtitle under it. */
		title?: boolean;
		subtitle?: string;
		/** The chooser is a bottom sheet (a tablet or a phone), not a popover. */
		sheet?: boolean;
	}
	let { app, title = false, subtitle = '', sheet = false }: Props = $props();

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
	aria-label={strings.topBar.plan(app.planLabel, title ? subtitle : '')}
	aria-haspopup="dialog"
	aria-expanded={panel.open}
	popovertarget={sheet ? undefined : popoverId}
	onclick={press}
>
	{#if !title}<Icon name="file" size={15} />{/if}
	<span class="text" aria-hidden="true">
		<span class="name">{app.planLabel}</span>
		{#if title && subtitle !== ''}<span class="sub">{subtitle}</span>{/if}
	</span>
	<Icon name="chevronDown" size={title ? 16 : 13} />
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
	.text {
		display: flex;
		flex-direction: column;
		min-inline-size: 0;
	}
	.name {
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
	/* The phone's header: the plan's name is the title, in the serif face, on the canvas. */
	.chip.title {
		padding: 0;
		border: 0;
		background: transparent;
		box-shadow: none;
		gap: 4px;
	}
	.chip.title:hover {
		background: transparent;
	}
	.chip.title .name {
		font-family: var(--font-display);
		font-size: 24px;
		font-weight: 400;
		line-height: 1.1;
	}
	.chip.title .sub {
		color: var(--color-text-muted);
		font-size: 12px;
		font-weight: 400;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	@media (pointer: coarse) {
		.chip {
			min-block-size: var(--size-tap);
		}
	}
</style>
