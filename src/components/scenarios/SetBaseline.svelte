<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	"Set baseline" (phase-5.md release 5), a row of the plan's settings: one button and one edit. Once there
	is a scenario to compare, the way to the variance.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { scenariosStrings as S } from '../../lib/strings-scenarios';

	/** `ondone`: the baseline is set, or the list was asked for; a sheet closes. */
	let { app, ondone }: { app: AppState; ondone?: () => void } = $props();
	const s = $derived(app.scenarios);
	/** The plan keeps its recorded work in one scenario, which the new one takes it from. */
	const tracked = $derived(!!app.run?.lastGood?.result.project?.trackingScenario);
	let busy = $state(false);
	let failed = $state(false);

	async function start(): Promise<void> {
		if (busy) return;
		busy = true;
		failed = !(await s.setBaseline(S.actual, S.baseline));
		busy = false;
		if (!failed) ondone?.();
	}
</script>

<div class="baseline" data-testid="baseline">
	{#if s.list.length > 1}
		{#if s.baseline !== null}
			<button
				type="button"
				onclick={() => {
					ondone?.();
					s.open = true;
				}}>{S.listOf(s.nameOf(s.shown), s.nameOf(s.baseline))}</button
			>
		{/if}
	{:else}
		<p>{S.about}</p>
		<p class="note">{tracked ? S.noteTracked : S.note}</p>
		{#if failed}<p class="wrong" role="alert">{S.failed}</p>{/if}
		<button
			type="button"
			class="primary"
			data-testid="set-baseline"
			disabled={app.readOnly || s.list.length === 0}
			onclick={() => void start()}>{S.set}</button
		>
	{/if}
</div>

<style>
	.baseline {
		display: grid;
		gap: var(--space-3);
		justify-items: start;
		font-size: var(--text-sm);
		line-height: var(--leading);
	}
	p {
		margin: 0;
	}
	.note {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.wrong {
		color: var(--color-ruby-ink);
	}
	button {
		min-block-size: var(--size-control);
		padding: var(--space-2) var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: center;
		cursor: pointer;
	}
	.primary {
		border-color: transparent;
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
</style>
