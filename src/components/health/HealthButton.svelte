<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Health button of the top bar (phase-3.md 9.1; phase-4.md 40, T35): an icon with the
	number of findings. It opens the right panel's Health tab on a desktop and a bottom sheet on a
	tablet and a phone. A phone shows it beside the plan's name, and only while there are findings (its
	status card always has the way in). The count is in the button's name, so a
	screen reader hears "Plan health: 12 problems" (10). Before the first report there is no number
	and the name is just "Plan health". Only this button, the state and the tabs are in a first
	load: the panel, the checks and the explainer are chunks that load when they are first needed.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { strings } from '../../lib/strings';
	import Icon from '../Icon.svelte';

	let { app, layout }: { app: AppState; layout: 'desktop' | 'tablet' | 'phone' } = $props();

	const health = $derived(app.health);
	const count = $derived(health.count);
	const name = $derived(strings.health.button(count));
	/** "999+" keeps the badge from growing past the button on a plan with hundreds of findings. */
	const badge = $derived(count === null ? '' : count > 999 ? '999+' : String(count));
</script>

{#if layout !== 'phone' || (count ?? 0) > 0}
	<button
		type="button"
		class="health-button"
		class:phone={layout === 'phone'}
		class:open={health.open}
		aria-label={name}
		aria-expanded={health.open}
		aria-controls={layout === 'desktop' ? 'inspector-panel' : undefined}
		aria-haspopup={layout === 'desktop' ? undefined : 'dialog'}
		title={name}
		data-testid="health-button"
		data-count={count ?? ''}
		onclick={() => health.toggle()}
	>
		<span class="pill">
			<Icon name="pulse" size={17} />
			{#if count !== null}
				<span class="count" class:zero={count === 0} aria-hidden="true" data-testid="health-count"
					>{badge}</span
				>
			{/if}
		</span>
	</button>
{/if}

<style>
	.health-button {
		position: relative;
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		gap: 4px;
		min-inline-size: var(--size-control);
		block-size: var(--size-control);
		padding-inline: 8px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
		color: var(--color-text);
		cursor: pointer;
	}
	.health-button:hover {
		background: var(--color-row-hover);
	}
	.health-button.open {
		border-color: var(--color-accent);
	}
	.health-button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.pill {
		display: contents;
	}
	.count {
		font-size: var(--text-xs);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
	.count.zero {
		color: var(--color-text-muted);
	}
	/* A narrow top bar (a container query of the bar, not the window) has no room for the number
	   beside the icon: it becomes a badge on the button's corner, so the buttons keep their space. */
	@container topbar (max-width: 899px) {
		.health-button {
			padding-inline: 0;
		}
		.count {
			position: absolute;
			inset-block-start: -7px;
			inset-inline-end: -6px;
			min-inline-size: 1.4em;
			padding: 2px 5px;
			border-radius: var(--radius-pill);
			background: var(--color-accent);
			color: var(--color-accent-text);
			text-align: center;
		}
		.count.zero {
			background: var(--color-badge-bg);
			color: var(--color-badge-text);
		}
	}
	/* Beside the plan's name: as high as the switch there, with the row's whole height to press. */
	.health-button.phone {
		min-block-size: var(--size-tap);
		min-inline-size: var(--size-tap);
		block-size: auto;
		padding: 8px 0 0;
		border: 0;
		background: transparent;
		box-shadow: none;
	}
	.phone .pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-block-size: 28px;
		padding-inline: 8px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface);
	}
	.phone .count {
		position: static;
		min-inline-size: 0;
		padding: 0;
		background: none;
		color: inherit;
	}
</style>
