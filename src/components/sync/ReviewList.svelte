<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The messages of a merge that needs a look (phase-4.md 26; T14 part two), in the Sync panel and the
	Commit sheet: the errors that block a commit, or the warnings neither side had, each with its
	words, its place ("plan.tjp, line 4") and "Show in text", which brings the editor on screen at the
	message (`AppState.shell`) and then calls `onshow` (the panel closes itself to uncover it).
	Errors and warnings are told apart by their words ("Error", "Warning") as well as by colour.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import type { TjpDiagnostic } from '../../lib/tjp/diagnostics-types';
	import { messageLine, placeOf } from '../../lib/sync/review-view';
	import { syncStrings as S } from '../../lib/strings-sync';

	interface Props {
		app: AppState;
		messages: readonly TjpDiagnostic[];
		kind: 'errors' | 'warnings';
		/** Called after "Show in text" went to a message. */
		onshow?: (() => void) | undefined;
		/** A line under the heading; the sheet says its own. */
		intro?: string | undefined;
	}
	let { app, messages, kind, onshow, intro }: Props = $props();

	const uid = $props.id();
	const heading = $derived(kind === 'errors' ? S.review.errorsHeading : S.review.warningsHeading);

	function show(d: TjpDiagnostic): void {
		const at = placeOf(d);
		if (!at) return;
		app.shell?.showInText(at);
		onshow?.();
	}
</script>

<section class="review" data-testid="review-{kind}" data-kind={kind} aria-labelledby="{uid}-h">
	<h3 id="{uid}-h">{heading}</h3>
	{#if intro}<p class="intro">{intro}</p>{/if}
	<ul>
		{#each messages as d, i (i)}
			{@const at = placeOf(d)}
			<li data-testid="review-message" data-id={d.messageId}>
				<p class="line">
					<strong class="sev">{d.severity === 'error' ? S.review.error : S.review.warning}:</strong>
					{messageLine(d)}
				</p>
				{#if at}
					<p class="where">
						<span>{S.review.where(at.file, d.line)}</span>
						<button type="button" class="link" onclick={() => show(d)}>{S.review.showInText}</button
						>
					</p>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	.review {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-inline-start-width: 4px;
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	.review[data-kind='errors'] {
		border-color: var(--color-ruby);
		background: var(--color-ruby-wash);
		color: var(--color-ruby-ink);
	}
	.review[data-kind='warnings'] {
		border-color: var(--color-brass-deep);
		background: var(--color-brass-wash);
		color: var(--color-brass-ink);
	}
	h3 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
	}
	p {
		margin: 0;
		line-height: var(--leading);
	}
	.intro {
		font-size: var(--text-xs);
	}
	ul {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.line {
		overflow-wrap: anywhere;
	}
	.where {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-3);
		font-size: var(--text-xs);
	}
	.link {
		min-block-size: var(--size-control);
		padding: 0 var(--space-2);
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-weight: 600;
		text-decoration: underline;
		cursor: pointer;
	}
	.link:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
