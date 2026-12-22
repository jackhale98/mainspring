<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The GitHub sheet (phase-4.md 7.3, 11.1, 18.22, 28, 29; T15): "Open from GitHub…", "Save to GitHub…" and
	Reconnect, in the shared modal bottom Sheet on every layout (centred on a desktop, full height on a
	tablet and a phone, as the Commit sheet is: sections 28 and 29). It is open while `app.githubAsk` is
	set; closing it any way answers the asker (`GitHubAsk.done`). A lazy chunk, mounted by App.svelte.
	What each step holds and does is lib/state/github-*.svelte.ts (sign-in, picking, the flow that joins
	them); the steps are GitHubSignIn, GitHubRepos and GitHubPlace, "Which plan?" is here.

	- **One flow per ask.** A new ask while the sheet is open ends the old flow (its asker is told no).
	  The sheet keeps what it showed while it slides away.
	- **Offline** is said at the top of every step, in the words of the chooser's row, and the lists load
	  again when the connection returns.
	- **Focus.** The sheet's first control takes it on opening; each step's heading takes it when the
	  step changes. Escape, the backdrop and the close button are Cancel.
	- **Styling.** The buttons, rows and fields of the steps are styled once here, under `.gh`.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import type { Detent } from '../../lib/inspector/detent';
	import { GitHubFlow } from '../../lib/state/github-flow.svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { LayoutState } from '../../lib/state/layout.svelte';
	import { Online } from '../../lib/state/online.svelte';
	import { sitePath } from '../../lib/site-path';
	import { githubStrings as G } from '../../lib/strings-github';
	import Sheet from '../Sheet.svelte';
	import GitHubPlace from './GitHubPlace.svelte';
	import GitHubRepos from './GitHubRepos.svelte';
	import GitHubSignIn from './GitHubSignIn.svelte';

	interface Props {
		app: AppState;
	}
	let { app }: Props = $props();

	const layout = new LayoutState();
	const online = new Online();
	onMount(() => () => {
		layout.dispose();
		online.dispose();
	});
	const compact = $derived(layout.kind !== 'desktop');
	let detent = $state<Detent | undefined>('full');

	const client = () =>
		import('../../lib/storage/github/github-shared').then((m) => m.githubClient());

	/** The app's own page is the callback address the GitHub App lists: its path, with no query. */
	const web = {
		leave: (url: string) => app.reloadPage(url),
		page: () => ({
			uri: new URL(sitePath('app/'), location.origin).href,
			back: location.search,
			plan: app.planKey,
			...(app.commitOpen && app.commitText !== null ? { commit: app.commitText } : {}),
		}),
	};

	/** The flow of the ask now, kept while the sheet slides away. */
	let flow = $state.raw<GitHubFlow | null>(null);
	$effect(() => {
		const ask = app.githubAsk;
		if (!ask) return;
		untrack(() => {
			flow?.close();
			detent = 'full';
			const made = new GitHubFlow(ask, { app, client, web }, () => {
				// Only the ask this flow is for: a newer one is not cleared by an older flow's end.
				if (app.githubAsk === ask) app.githubAsk = null;
			});
			flow = made;
			void made.start();
		});
	});
	// Gone with the page: nothing in flight outlives the sheet.
	$effect(() => () => flow?.close());

	// The lists load again when the connection returns, if they failed for lack of it.
	let wasOnline = true;
	$effect(() => {
		const now = online.value;
		const f = untrack(() => flow);
		if (now && !wasOnline && f) f.retryOffline();
		wasOnline = now;
	});

	const title = $derived(flow ? G.title[flow.mode] : G.title.open);
	let top: HTMLDivElement | undefined = $state();
	// A step that ends with a question takes the focus to its first button.
	$effect(() => {
		if (flow?.step === 'plan')
			void tick().then(() => top?.querySelector<HTMLButtonElement>('[data-plan-choice]')?.focus());
	});
</script>

<svelte:window onpageshow={() => flow?.sign.cameBack()} />
<svelte:document
	onvisibilitychange={() => {
		if (document.visibilityState === 'visible') flow?.sign.cameBack();
	}}
/>

<Sheet
	open={app.githubAsk !== null}
	side="bottom"
	{title}
	testid="github-sheet"
	detent={compact ? detent : undefined}
	ondetent={(d) => (detent = d)}
	onclose={() => flow?.close()}
>
	{#if flow}
		<div
			class="gh"
			data-testid="github-body"
			data-mode={flow.mode}
			data-step={flow.step}
			bind:this={top}
		>
			{#if !online.value}
				<p class="offline" role="status" data-testid="github-offline">{G.offline}</p>
			{/if}
			{#if flow.step === 'sign-in'}
				<GitHubSignIn {flow} online={online.value} />
			{:else if flow.step === 'repos'}
				<GitHubRepos {flow} />
			{:else if flow.step === 'place'}
				<GitHubPlace {flow} />
			{:else if flow.step === 'working'}
				<p class="working" role="status" data-testid="github-working">
					<span class="spin" aria-hidden="true"></span>
					{flow.pick.working === 'saving' ? G.place.saving : G.place.opening}
				</p>
			{:else if flow.pick.question}
				{@const q = flow.pick.question}
				<div class="which" data-testid="github-which">
					<h3>{G.plan.title}</h3>
					<p>{G.plan.text(q.where, q.plans.length)}</p>
					<ul>
						{#each q.plans as p (p)}
							<li>
								<button
									type="button"
									class="primary"
									data-plan-choice={p}
									onclick={() => flow?.pick.answer(p)}>{p}</button
								>
							</li>
						{/each}
					</ul>
					<button type="button" class="plain" onclick={() => flow?.pick.answer(null)}
						>{G.plan.cancel}</button
					>
				</div>
			{/if}
		</div>
	{/if}
</Sheet>

<style>
	.gh {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		font-size: var(--text-sm);
	}
	.offline {
		margin: 0;
		padding: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		line-height: var(--leading);
	}
	.working {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
	}
	.spin {
		flex: none;
		inline-size: 1rem;
		block-size: 1rem;
		border: 2px solid var(--color-border-strong);
		border-block-start-color: var(--color-accent);
		border-radius: 50%;
		animation: turn 0.9s linear infinite;
	}
	@keyframes turn {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spin {
			animation: none;
		}
	}
	.which {
		display: grid;
		gap: var(--space-3);
	}
	.which ul {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.which p {
		margin: 0;
		line-height: var(--leading);
		overflow-wrap: anywhere;
	}

	/* What the steps share, once: headings, buttons, rows and fields (the steps' own styles are local). */
	.gh :global(h3) {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 700;
	}
	.gh :global(button) {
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
	.gh :global(button.primary),
	.gh :global(a.primary) {
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-accent);
		border-radius: var(--radius-pill);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font: inherit;
		font-weight: 600;
	}
	/* A link that leads to GitHub and is not the step's main action. */
	.gh :global(a.secondary) {
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font-weight: 600;
	}
	.gh :global(button.primary:hover),
	.gh :global(a.primary:hover) {
		background: var(--color-accent-hover);
	}
	.gh :global(button.plain) {
		border-color: transparent;
		background: transparent;
		color: var(--color-text-muted);
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.gh :global(button[aria-disabled='true']) {
		opacity: 0.6;
		cursor: not-allowed;
	}
	.gh :global(button:disabled) {
		cursor: not-allowed;
	}
	.gh :global(button:focus-visible),
	.gh :global(a:focus-visible),
	.gh :global(input:focus-visible),
	.gh :global(select:focus-visible) {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.gh :global(button.row) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		inline-size: 100%;
		min-block-size: 40px;
		padding: var(--space-2);
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		text-align: start;
		font-weight: 400;
	}
	.gh :global(button.row:hover:not(:disabled)) {
		background: var(--color-row-hover);
	}
	.gh :global(button.row .name) {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.gh :global(button.row .text) {
		display: flex;
		flex-direction: column;
		min-inline-size: 0;
	}
	.gh :global(.sub) {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: var(--leading);
	}
	.gh :global(button.primary .sub) {
		color: inherit;
	}
	.gh :global(.input) {
		inline-size: 100%;
		box-sizing: border-box;
		min-inline-size: 0;
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
	}
	@media (pointer: coarse) {
		.gh :global(button),
		.gh :global(a.primary),
		.gh :global(a.secondary) {
			min-block-size: var(--size-tap);
		}
		.gh :global(button.row) {
			min-block-size: var(--size-tap);
		}
		/* iOS zooms into a field with smaller text. */
		.gh :global(.input) {
			font-size: max(16px, 1em);
		}
	}
</style>
