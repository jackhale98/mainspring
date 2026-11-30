<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The two questions that opening, saving and exporting files can ask (phase-4.md 18.11, 18.22; T15),
	in one modal bottom Sheet (the shared one, as the New plan sheet): a lazy chunk that App.svelte
	mounts when `app.planQuestion` or `app.lossyQuestion` is set.
	- "Which plan?" when a folder or the opened files hold several `.tjp` files: a button per plan
	  and Cancel, the focus on the first plan.
	- "Some bytes are not text" before Save to… or Export writes files that had bytes that are not
	  UTF-8 (they come out with replacement characters): the files are named, "Save anyway" or
	  "Export anyway" writes, Cancel (the focus) leaves everything as it was.
	Closing the sheet any other way (Escape, the backdrop, the close button) is Cancel. The sheet keeps
	what it showed while it slides away (the question is gone from the app by then).
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import type { LossyAsk, PlanAsk } from '../../lib/state/plan-files';
	import { chooserStrings as C } from '../../lib/strings-chooser';
	import Sheet from '../Sheet.svelte';

	interface Props {
		app: AppState;
	}
	let { app }: Props = $props();

	type Shown = { kind: 'which'; q: PlanAsk } | { kind: 'lossy'; q: LossyAsk };
	/** The question asked now, as the sheet shows it. */
	const asked = $derived<Shown | null>(
		app.planQuestion
			? { kind: 'which', q: app.planQuestion }
			: app.lossyQuestion
				? { kind: 'lossy', q: app.lossyQuestion }
				: null,
	);
	/**
	 * What the sheet shows: the question asked now, in the same update that opens the sheet (so that its
	 * `autofocus` button is in the dialog when it opens), and the last one while the sheet slides away.
	 */
	let last = $state.raw<Shown | null>(null);
	$effect(() => {
		if (asked) last = asked;
	});
	const shown = $derived(asked ?? last);
	const open = $derived(app.planQuestion !== null || app.lossyQuestion !== null);

	/** The person closed the sheet without an answer: that is Cancel (once, if still asked). */
	function cancel(): void {
		const s = shown;
		if (!s) return;
		if (s.kind === 'which' && app.planQuestion === s.q) s.q.answer(null);
		if (s.kind === 'lossy' && app.lossyQuestion === s.q) s.q.answer(false);
	}
</script>

<Sheet
	{open}
	side="bottom"
	title={shown?.kind === 'lossy' ? C.lossy.title : C.which.title}
	testid="files-question"
	onclose={cancel}
>
	{#if shown?.kind === 'which'}
		{@const q = shown.q}
		<div class="body" data-testid="plan-question" data-kind="which">
			<p>{C.which.text(q.where, q.plans.length)}</p>
			<ul>
				{#each q.plans as p, i (p)}
					<li>
						<!-- svelte-ignore a11y_autofocus -->
						<button type="button" class="primary" autofocus={i === 0} onclick={() => q.answer(p)}
							>{p}</button
						>
					</li>
				{/each}
			</ul>
			<button type="button" class="plain" onclick={() => q.answer(null)}>{C.which.cancel}</button>
		</div>
	{:else if shown?.kind === 'lossy'}
		{@const q = shown.q}
		<div class="body" data-testid="lossy-question" data-kind="lossy">
			<p>{C.lossy.text(q.files, q.what)}</p>
			<div class="pair">
				<!-- svelte-ignore a11y_autofocus -->
				<button type="button" class="plain" autofocus onclick={() => q.answer(false)}
					>{C.lossy.cancel}</button
				>
				<button type="button" class="primary" onclick={() => q.answer(true)}
					>{q.what === 'save' ? C.lossy.save : C.lossy.export}</button
				>
			</div>
		</div>
	{/if}
</Sheet>

<style>
	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
	p {
		margin: 0;
		line-height: var(--leading);
		overflow-wrap: anywhere;
	}
	ul {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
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
		text-align: center;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	li button {
		inline-size: 100%;
	}
	button.primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button.primary:hover {
		background: var(--color-accent-hover);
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
