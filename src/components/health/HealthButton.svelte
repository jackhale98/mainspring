<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Health button of a phone's top bar (phase-3.md 9.1; phase-4.md 40, T35), beside the plan's name:
	an icon with the number of findings, only while there are any (the status card always has the way
	in). It opens the Health sheet. The count is in the button's name, so a
	screen reader hears "Plan health: 12 problems" (10). A desktop and a tablet have the button in the
	bar on the left (app/SideBar.svelte).
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { strings } from '../../lib/strings';
	import Icon from '../Icon.svelte';

	let { app }: { app: AppState } = $props();

	const health = $derived(app.health);
	const count = $derived(health.count);
	const name = $derived(strings.health.button(count));
	/** "999+" keeps the badge from growing past the button on a plan with hundreds of findings. */
	const badge = $derived(count === null ? '' : count > 999 ? '999+' : String(count));
</script>

{#if (count ?? 0) > 0}
	<button
		type="button"
		class="health-button"
		aria-label={name}
		aria-expanded={health.open}
		aria-haspopup="dialog"
		title={name}
		data-testid="health-button"
		data-count={count ?? ''}
		onclick={() => health.toggle()}
	>
		<span class="pill">
			<Icon name="pulse" size={17} />
			<span class="count" aria-hidden="true" data-testid="health-count">{badge}</span>
		</span>
	</button>
{/if}

<style>
	/* As high as the switch beside the plan's name, with the row's whole height to press. */
	.health-button {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		min-block-size: var(--size-tap);
		min-inline-size: var(--size-tap);
		padding: 8px 0 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-text);
		cursor: pointer;
	}
	.health-button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-block-size: 28px;
		padding-inline: 8px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}
	.health-button:hover .pill {
		background: var(--color-row-hover);
	}
	.count {
		font-size: var(--text-xs);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
</style>
