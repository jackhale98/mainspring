<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The commits waiting to be sent (phase-4.md 7.3, 8.1 #6, 11.1; T14 part two), listed oldest first,
	the order they go out in. Each can be discarded, and discarding asks first, in the row, and offers
	Export (8.1 #6): the plan's text stays in the workspace either way, only the queued commit goes.
	The question has the focus on "Keep it", so that Enter cannot discard by mistake; after a discard
	the focus goes to the list's heading, since the row it was on is gone.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { queueRows } from '../../lib/sync/panel';
	import { syncStrings as S } from '../../lib/strings-sync';

	interface Props {
		app: AppState;
		/** Said politely when a commit was discarded. */
		onnote: (text: string) => void;
		/** The last row went: the focus has nowhere in the list to be. */
		onempty: () => void;
	}
	let { app, onnote, onempty }: Props = $props();

	const rows = $derived(queueRows(app.sync?.queue ?? []));
	let asking = $state<string | null>(null);
	let busy = $state(false);
	let heading: HTMLElement | undefined = $state();

	/** "Keep it": the question goes, and the focus returns to the row's Discard. */
	async function keep(id: string): Promise<void> {
		asking = null;
		await tick();
		document.querySelector<HTMLElement>(`[data-discard="${CSS.escape(id)}"]`)?.focus();
	}

	async function discard(id: string): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await app.sync?.discardQueued(id);
			asking = null;
			onnote(S.queue.discarded);
			await tick();
			// The list's heading, or, with nothing left in it, the panel's sentence.
			if (heading) heading.focus();
			else onempty();
		} finally {
			busy = false;
		}
	}
</script>

{#if rows.length > 0}
	<section class="queue" data-testid="sync-queue" aria-labelledby="queue-h">
		<h3 id="queue-h" tabindex="-1" bind:this={heading}>{S.queue.heading}</h3>
		<ul>
			{#each rows as r (r.id)}
				<li data-testid="queue-item">
					<div class="what">
						<span class="subject">{r.subject}</span>
						<span class="meta">{r.meta}</span>
					</div>
					{#if asking === r.id}
						<div class="ask" role="group" aria-label={S.queue.askTitle} data-testid="queue-ask">
							<p><strong>{S.queue.askTitle}</strong> {S.queue.askText}</p>
							<div class="buttons">
								<!-- svelte-ignore a11y_autofocus -->
								<button type="button" autofocus onclick={() => keep(r.id)}>{S.queue.keep}</button>
								<button
									type="button"
									onclick={() =>
										void (app.filesLoad === 'ready' ? app.exportPlan() : app.warmFiles())}
									>{S.queue.export}</button
								>
								<button
									type="button"
									class="danger"
									aria-disabled={busy ? 'true' : undefined}
									onclick={() => discard(r.id)}>{S.queue.discardYes}</button
								>
							</div>
						</div>
					{:else}
						<button
							type="button"
							class="plain"
							data-discard={r.id}
							aria-label={S.queue.discardLabel(r.subject)}
							onclick={() => (asking = r.id)}>{S.queue.discard}</button
						>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.queue {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	h3 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
	}
	h3:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	ul {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	.what {
		display: grid;
		min-inline-size: 0;
		flex: 1 1 8rem;
	}
	.subject {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.meta {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.ask {
		flex-basis: 100%;
		display: grid;
		gap: var(--space-2);
	}
	.ask p {
		margin: 0;
		line-height: var(--leading);
	}
	.buttons {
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
		cursor: pointer;
	}
	button.danger {
		border-color: var(--color-ruby);
		background: var(--color-ruby);
		color: var(--color-bg);
	}
	button[aria-disabled='true'] {
		opacity: 0.6;
		cursor: progress;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
