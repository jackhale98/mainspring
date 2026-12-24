<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	"Status" as one line that opens in place: in the side panel of a desktop, label beside value as the
	other settings there, and in an opened card of the board and My work. A native <details>, so that it
	opens in a read-only tab too. (A sheet's details have their own rows: StatusSummary and StatusBody.)
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { statusStrings as S } from '../../lib/strings-status';
	import type { SourceRange } from '../../lib/tjp/index';
	import Icon from '../Icon.svelte';
	import StatusBody from './StatusBody.svelte';
	import StatusSummary from './StatusSummary.svelte';

	interface Props {
		app: AppState;
		task: string;
		/** `main` and `section`: among the panel's settings, or its named sections; `card` in a card. */
		place: 'main' | 'section' | 'card';
		onshow?: ((at: SourceRange) => void) | undefined;
	}
	let { app, task, place, onshow }: Props = $props();
	let open = $state(false);
</script>

<details class="row {place}" ontoggle={(e) => (open = e.currentTarget.open)} data-status={place}>
	<summary>
		<svelte:element this={place === 'card' ? 'span' : 'h3'} class="name">{S.title}</svelte:element>
		<span class="value"><StatusSummary {app} {task} /></span>
		<span class="chevron"><Icon name="chevronDown" size={16} /></span>
	</summary>
	{#if open}<div class="content"><StatusBody {app} {task} {onshow} /></div>{/if}
</details>

<style>
	summary {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-control);
		/* The outline of the focus has room around the text. */
		margin-inline: calc(-1 * var(--space-2));
		padding-inline: var(--space-2);
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.name {
		flex: none;
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.value {
		flex: 1 1 0;
		min-inline-size: 0;
		/* Its one long line never widens the card or the panel around it. */
		contain: inline-size;
		overflow: hidden;
		font-size: var(--text-sm);
		text-align: end;
		white-space: nowrap;
	}
	.chevron {
		display: grid;
		color: var(--color-text-muted);
	}
	.row[open] .chevron {
		rotate: 180deg;
	}
	/* The name in the column of the other settings' names, the value where their fields are. */
	.main .name {
		inline-size: var(--beside);
		color: var(--color-text-muted);
		font-weight: 400;
	}
	.main .value {
		text-align: start;
	}
	.section {
		border-block-start: 1px solid var(--color-border);
	}
	.section summary {
		min-block-size: 2.75rem;
	}
	.content {
		padding-block: var(--space-1) var(--space-3);
	}
	summary:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
		border-radius: var(--radius-sm);
	}
</style>
