<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The way out of an error of a frozen plan (ADR-0029 #11; phase-5.md release 10): under the top bar, the
	error and a button that looks for what helps (lib/state/freeze-way-flow.svelte.ts). A lazy chunk, once a
	plan with recorded work has errors.
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { frozenDay, wayHost } from '../../lib/state/freeze-host';
	import { WayOutFlow, type Stopped } from '../../lib/state/freeze-way-flow.svelte';
	import { freezeStrings } from '../../lib/strings-freeze';

	let { app }: { app: AppState } = $props();
	const S = freezeStrings.way;
	// The app is one object for the life of the shell.
	// svelte-ignore state_referenced_locally
	const host = wayHost(app);
	const flow = new WayOutFlow(host);
	/** A half-typed line is no error yet: it has to stand this long, in ms. */
	const SETTLE = 1500;

	const stopped = $derived(host.stopped());
	let shown = $state.raw<Stopped | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;

	// Another plan is open: what was found is of the one before.
	$effect(() => {
		void app.openSerial;
		untrack(hide);
	});
	$effect(() => {
		const at = stopped;
		const ok = app.run?.status === 'ok';
		untrack(() => {
			clearTimeout(timer);
			if (ok) return hide();
			if (!at || frozenDay(app) === null) return;
			// Another text: what was found, or is being looked for, is of the old one.
			if (shown && at.ws !== shown.ws) flow.cancel();
			if (shown) shown = at;
			else timer = setTimeout(() => (shown = at), SETTLE);
		});
	});
	function hide(): void {
		shown = null;
		flow.cancel();
	}
	onDestroy(() => {
		clearTimeout(timer);
		flow.cancel();
	});

	const found = $derived(flow.state.kind === 'found' ? flow.state : null);
	const names = $derived(freezeStrings.names(found?.names ?? []));
</script>

{#if shown}
	<section class="notice" aria-labelledby="way-out-title" data-testid="way-out">
		<div class="words" role="status">
			<p class="title" id="way-out-title">{S.title}</p>
			{#if found}
				<p data-testid="way-found">
					{!found.way ? S.none : found.way.all ? S.all(names) : S.clear(names)}
				</p>
			{:else if flow.state.kind === 'looking'}
				<p><span class="spinner" aria-hidden="true"></span>{S.looking}</p>
			{:else}
				<p>{flow.state.kind === 'failed' ? S.failed : shown.message.text}</p>
			{/if}
		</div>
		{#if !app.readOnly}
			<div class="actions">
				{#if found?.way}
					<button type="button" class="primary" onclick={() => void flow.apply()}>
						{found.way.all ? freezeStrings.unfreeze : S.clearButton}
					</button>
				{:else if flow.state.kind === 'looking'}
					<button type="button" onclick={() => flow.cancel()}>{S.cancel}</button>
				{:else if !found}
					<button type="button" class="primary" onclick={() => void flow.find()}>
						{flow.state.kind === 'failed' ? S.retry : S.find}
					</button>
				{/if}
				{#if found && app.history.canUndo}
					<button type="button" onclick={() => app.history.undo()}>{app.history.undoLabel}</button>
				{/if}
			</div>
		{/if}
	</section>
{/if}

<style>
	.notice {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-4);
		margin-block-end: var(--gap-panel);
		padding: var(--space-3) var(--space-3) var(--space-3) var(--space-4);
		border: 1px solid var(--color-diagnostic-error);
		border-radius: 14px;
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
		color: var(--color-text);
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}
	.words {
		flex: 1 1 18rem;
		min-inline-size: 0;
	}
	p {
		margin: 0;
	}
	.title {
		color: var(--color-diagnostic-error);
		font-weight: 600;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-2);
		margin-inline-start: auto;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	button.primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.spinner {
		display: inline-block;
		inline-size: 0.875rem;
		block-size: 0.875rem;
		margin-inline-end: var(--space-2);
		border: 2px solid var(--color-border-strong);
		border-block-start-color: var(--color-accent);
		border-radius: 50%;
		vertical-align: -2px;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			rotate: 1turn;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spinner {
			animation: none;
		}
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
</style>
