<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Opens Ask for updates (ADR-0024; updates/UpdatesSheet.svelte, a chunk of its own). -->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { workStrings as S } from '../../lib/strings-work';

	let { app, show }: { app: Pick<AppState, 'updatesAsk'>; show: boolean } = $props();
</script>

{#if show}<button
		type="button"
		class="ask"
		data-testid="updates-open"
		onclick={() => (app.updatesAsk = { reply: null })}>{S.askUpdates}</button
	>{/if}

<style>
	.ask {
		flex: none;
		min-block-size: var(--gantt-chip-height, 2rem);
		padding-inline: 12px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-xs);
		font-weight: 600;
		text-align: center;
		white-space: nowrap;
		cursor: pointer;
	}
	.ask:hover {
		background: var(--color-row-hover);
	}
	.ask:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.ask {
			min-block-size: var(--size-tap);
		}
	}
</style>
