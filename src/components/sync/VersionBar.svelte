<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The bar over an open past version (phase-4.md 44, T42), in the notice slot under the top bar on every
	layout: which commit it is, that it is read only, and what can be done: back to the plan, the text that
	commit changed (a sheet with TextDiff.svelte, as the Commit sheet shows it), and Restore,
	which gives the plan the version's text as one undo step. A lazy chunk, mounted by
	PlanNotice.svelte.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { errorOf } from '../../lib/state/plan-files';
	import { dayOf, subjectOf, versionChanges } from '../../lib/state/plan-versions';
	import type { PastVersion } from '../../lib/state/plan-versions';
	import { versionProblem, versionStrings as V } from '../../lib/strings-versions';
	import Icon from '../Icon.svelte';
	import Sheet from '../Sheet.svelte';
	import TextDiff from './TextDiff.svelte';

	interface Props {
		app: AppState;
		past: PastVersion;
	}
	let { app, past }: Props = $props();
	const B = V.bar;

	let busy = $state(false);
	let problem = $state('');
	let open = $state(false);
	let changes = $state.raw<Awaited<ReturnType<typeof versionChanges>> | null>(null);
	let changesProblem = $state('');
	const subject = $derived(subjectOf(past.version));

	async function go(what: 'backToPlan' | 'bringBack'): Promise<void> {
		if (busy) return;
		busy = true;
		problem = '';
		const was = past;
		try {
			await app.versions((m, h) => m[what](h));
			// Still here: the plan did not open. Gone, the focus goes to the status, which says where one is.
			if (app.past === was) problem = V.failed.default;
			else document.querySelector<HTMLElement>('[data-testid="sync-status"]')?.focus();
		} catch (e) {
			problem = versionProblem(errorOf(e).kind);
		} finally {
			busy = false;
		}
	}

	async function show(): Promise<void> {
		open = true;
		if (changes) return;
		changesProblem = '';
		try {
			changes = await versionChanges(past);
		} catch (e) {
			changesProblem = versionProblem(errorOf(e).kind);
		}
	}
</script>

<section class="bar" aria-label={B.label} data-testid="version-bar" data-version={past.version.sha}>
	<button
		type="button"
		class="back"
		aria-label={B.back}
		title={B.back}
		aria-disabled={busy ? 'true' : undefined}
		onclick={() => go('backToPlan')}><Icon name="chevronLeft" size={18} /></button
	>
	<div class="text" role="status">
		<p class="subject" title={subject}>{subject}</p>
		<p class="sub">{[B.text, dayOf(past.version)].filter(Boolean).join(' · ')}</p>
	</div>
	<button type="button" aria-haspopup="dialog" aria-label={B.changesLabel} onclick={show}
		>{B.changes}</button
	>
	{#if !past.only}
		<button
			type="button"
			class="primary"
			aria-label={B.bringLabel}
			aria-disabled={busy ? 'true' : undefined}
			onclick={() => go('bringBack')}>{B.bring}</button
		>
	{/if}
	{#if past.only}<p class="note">{B.only[past.only]}</p>{/if}
	{#if problem}<p class="note" role="alert">{problem}</p>{/if}
</section>
<Sheet
	{open}
	side="bottom"
	title={B.changesTitle}
	testid="version-changes"
	onclose={() => (open = false)}
>
	<div class="changes">
		<p>{B.changesIntro(subject)}</p>
		{#if changesProblem}
			<p role="alert">{changesProblem}</p>
			<button type="button" onclick={show}>{V.retry}</button>
		{:else if !changes}
			<p role="status">{V.loading}</p>
		{:else if changes.size === 0}
			<p>{B.noChanges}</p>
		{:else}
			<TextDiff files={changes} />
		{/if}
	</div>
</Sheet>

<style>
	/* One row on every layout; only a problem or why it cannot be restored takes a second one. */
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin-block-end: var(--gap-panel);
		padding: var(--space-2);
		border-radius: 14px;
		background: var(--color-brass-wash);
		box-shadow: var(--shadow-chip);
		color: var(--color-brass-ink);
		font-size: var(--text-sm);
	}
	.text {
		flex: 1 1 0;
		min-inline-size: 0;
		line-height: 1.3;
	}
	p {
		margin: 0;
	}
	.subject,
	.sub {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.subject {
		font-weight: 600;
	}
	.sub,
	.note {
		font-size: var(--text-xs);
	}
	.note {
		flex: 1 0 100%;
		padding: 0 var(--space-2) var(--space-1);
	}
	.changes {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
	button {
		flex: none;
		min-block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	button.back {
		display: grid;
		place-items: center;
		min-inline-size: var(--size-control);
		margin-inline: calc(-1 * var(--space-1)) calc(-1 * var(--space-2));
		padding: 0;
		border-color: transparent;
		background: none;
		color: inherit;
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
		button.back {
			min-inline-size: var(--size-tap);
		}
	}
</style>
