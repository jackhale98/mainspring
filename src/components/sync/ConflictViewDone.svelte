<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What Apply came to (phase-4.md 8.3 "Apply and check"; T16), inside the conflict view: the merge is
	in the text as one undo step, and the engine has checked it.
	- It schedules: "Commit merge" opens the Commit sheet (a folder: Save writes it).
	- It does not: the errors are listed with "Show in text", the status is `blocked`, and there is no
	  way to commit it from here or anywhere (18.9). Fix the text, then commit from the Sync panel.
	- It has a warning neither side had (26): "Review and commit" opens the Commit sheet, which shows
	  it and takes the one tap.
	The heading takes the focus, so a screen reader reads what happened.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import type { ConflictFlow } from '../../lib/sync/conflict-flow.svelte';
	import { doneSentence, type Done } from '../../lib/sync/conflict-view';
	import { bySeverity } from '../../lib/sync/review-view';
	import { conflictStrings as S } from '../../lib/strings-conflict';
	import ReviewList from './ReviewList.svelte';

	interface Props {
		app: AppState;
		flow: ConflictFlow;
		done: Done;
	}
	let { app, flow, done }: Props = $props();

	let heading: HTMLElement | undefined = $state();
	onMount(() => heading?.focus({ preventScroll: true }));

	const D = S.done;
	const place = $derived(flow.place);
	const title = $derived(
		done.kind === 'ok' ? D.headingOk : done.kind === 'blocked' ? D.headingBlocked : D.headingReview,
	);
	const sentence = $derived(doneSentence(done, place));
	const warnings = $derived(
		done.kind === 'review' ? bySeverity(done.review.messages).warnings : [],
	);
	/** A folder's merge that does not schedule: its errors are listed, Save stays (18.9). */
	const folderErrors = $derived(done.kind === 'ok' ? (done.errors ?? []) : []);
	let busy = $state(false);

	async function commit(): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await flow.commit();
		} finally {
			busy = false;
		}
	}
</script>

<div class="done" data-testid="conflict-done" data-kind={done.kind}>
	<h3 tabindex="-1" bind:this={heading} data-testid="conflict-done-heading">{title}</h3>
	<p role="status" data-testid="conflict-done-text">{sentence}</p>
	{#if done.kind === 'blocked'}
		{#if done.errors.length > 0}
			<ReviewList {app} messages={done.errors} kind="errors" onshow={() => flow.close()} />
		{/if}
		<p class="hint">{D.blockedNext}</p>
	{:else if done.kind === 'review'}
		<ReviewList {app} messages={warnings} kind="warnings" onshow={() => flow.close()} />
	{:else if folderErrors.length > 0}
		<ReviewList {app} messages={folderErrors} kind="errors" onshow={() => flow.close()} />
	{/if}
	{#if flow.problem}
		<div class="problem" role="alert" data-testid="conflict-problem">
			<p>{flow.problem.text}</p>
			{#if flow.problem.reconnect}
				<button type="button" onclick={() => void flow.reconnect()}>{S.buttons.reconnect}</button>
			{/if}
		</div>
	{/if}
	<div class="buttons">
		<button type="button" data-testid="conflict-close" onclick={() => flow.close()}
			>{S.buttons.close}</button
		>
		{#if (done.kind === 'ok' && done.commit) || done.kind === 'review'}
			<button
				type="button"
				class="primary"
				data-testid="conflict-commit"
				aria-disabled={busy ? 'true' : undefined}
				onclick={commit}
				>{done.kind === 'review'
					? S.buttons.review
					: place === 'folder'
						? S.buttons.save
						: S.buttons.commit}</button
			>
		{/if}
	</div>
</div>

<style>
	.done {
		display: grid;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
	h3 {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 700;
	}
	h3:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	p {
		margin: 0;
		line-height: var(--leading);
	}
	.problem {
		display: grid;
		gap: var(--space-2);
		justify-items: start;
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	button {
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
	button[aria-disabled='true'] {
		opacity: 0.6;
		cursor: progress;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
</style>
