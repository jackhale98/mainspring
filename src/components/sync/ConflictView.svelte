<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The conflict view (phase-4.md 8.3, 11.1, 28, 29; T16): what GitHub (or the folder) changed in the
	same places as you did, with a choice for each, then Apply. It is the shared modal bottom Sheet,
	large: full height on a tablet and a phone, a wide dialog on a desktop. A lazy chunk, mounted by
	the status control; `app.conflictOpen` opens it (the panel's "Resolve N conflicts…", the Commit
	sheet's conflict answer) and it clears the flag when it closes. While it is open the update's
	Reload asks first (`AppState.conflictViewOpen` is `conflictOpen`).

	- Header: "2 conflicts with GitHub: commit 3f2a91b by its author, 10 min. ago" (a folder: "changed
	  on disk").
	- One group per task or resource for attribute conflicts (You, GitHub, Before), one each for a block,
	  a run of text and a file; the choices are a radio group (Keep mine, Take theirs, Keep both where
	  the merge allows it, Edit…), with a sentence on what the chosen one leaves out.
	- Later closes the view and keeps your text, the queue, the stored conflict and the choices.
	  Download both versions saves yours and theirs as a .zip. Apply is available once every conflict
	  has a choice: it applies the resolved text as one undo step and waits for the engine
	  (`ConflictViewDone`).
	- Focus: on open the header; on Apply the result (or the note); on close back to what opened it.

	What it does is lib/sync/conflict-flow.svelte.ts; the text of every choice is `resolve()`'s.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { ConflictFlow } from '../../lib/sync/conflict-flow.svelte';
	import { conflictStrings as S } from '../../lib/strings-conflict';
	import Sheet from '../Sheet.svelte';
	import ConflictViewDone from './ConflictViewDone.svelte';
	import ConflictViewItem from './ConflictViewItem.svelte';

	interface Props {
		app: AppState;
		/** Gives the focus back to the control when the sheet has closed over nothing that has it. */
		restore?: (() => void) | undefined;
	}
	let { app, restore }: Props = $props();

	const uid = $props.id();
	// svelte-ignore state_referenced_locally
	const flow = new ConflictFlow(app);
	let heading: HTMLElement | undefined = $state();
	let noteEl: HTMLElement | undefined = $state();
	let body: HTMLElement | undefined = $state();

	// Each time it opens: the choices made before, and the merge of the text now.
	$effect(() => {
		if (!app.conflictOpen) return;
		untrack(() => flow.start());
		void focusHeading();
		return () => flow.stop();
	});

	/** The dialog opens a moment after the flag turns (a touch keyboard goes first): wait for it. */
	async function focusHeading(): Promise<void> {
		for (let i = 0; i < 30; i++) {
			await new Promise<void>((r) => requestAnimationFrame(() => r()));
			if (!app.conflictOpen) return;
			if (heading?.closest('dialog')?.open) {
				heading.focus({ preventScroll: true });
				return;
			}
		}
	}

	// A note (new conflicts, a failure) takes the focus, as the result does.
	$effect(() => {
		if (!flow.note) return;
		void tick().then(() => noteEl?.focus({ preventScroll: true }));
	});

	onMount(() => () => flow.stop());

	const cs = $derived(flow.state);
	const n = $derived(flow.conflicts.length);
	const lossy = $derived([...(cs?.theirs.lossy ?? [])].sort());
	const applying = $derived(flow.step === 'applying');
	const noteText = $derived.by((): string => {
		const note = flow.note;
		if (!note) return '';
		if (note.kind === 'again') return S.status.newConflicts(note.conflicts);
		if (note.kind === 'gone') return S.status.gone;
		return note.kind === 'offline' ? S.status.offline : S.status.failed;
	});

	/** Apply with a conflict still open does not apply: it takes the person to the first one. */
	function apply(): void {
		if (applying) return;
		if (!flow.complete) {
			const first = flow.remaining[0];
			const box = first
				? [...(body?.querySelectorAll<HTMLElement>('[data-conflict-id]') ?? [])].find(
						(e) => e.dataset['conflictId'] === first.id,
					)
				: undefined;
			(box?.querySelector('input[type="radio"]') as HTMLElement | null)?.focus();
			return;
		}
		void flow.apply();
	}
</script>

<Sheet
	open={app.conflictOpen}
	side="bottom"
	title={S.title}
	testid="conflict-view"
	large
	onclose={() => flow.later()}
	onleft={() => restore?.()}
>
	<div
		class="view"
		bind:this={body}
		data-testid="conflict-body"
		data-step={flow.step}
		data-place={flow.place}
		aria-busy={applying || !flow.fresh ? 'true' : undefined}
	>
		{#if flow.step === 'done' && flow.done}
			<ConflictViewDone {app} {flow} done={flow.done} />
		{:else}
			<h3
				class="header"
				id="{uid}-h"
				tabindex="-1"
				bind:this={heading}
				data-testid="conflict-header"
			>
				{cs ? flow.header : S.title}
			</h3>
			{#if cs && n > 0}<p class="intro">{S.intro(S.side.theirs[flow.place])}</p>{/if}
			{#if flow.note}
				<p
					class="note"
					tabindex="-1"
					role={flow.note.kind === 'gone' ? 'status' : 'alert'}
					bind:this={noteEl}
					data-testid="conflict-note"
					data-kind={flow.note.kind}
				>
					{noteText}
				</p>
			{/if}
			{#if applying}<p class="note" role="status" data-testid="conflict-applying">
					{S.status.applying}
				</p>{/if}
			{#if cs}
				<div class="tools">
					<button
						type="button"
						class="plain"
						data-testid="conflict-download"
						aria-disabled={flow.downloading ? 'true' : undefined}
						onclick={() => void flow.download()}
						>{flow.downloading ? S.buttons.downloading : S.buttons.download}</button
					>
					{#if flow.said}<span class="said" role="status" data-testid="conflict-said"
							>{flow.said}</span
						>{/if}
				</div>
				{#if lossy.length > 0}<p class="hint">{S.download.lossy(lossy)}</p>{/if}
			{/if}
			<div class="groups">
				{#each flow.groups as g, gi (g.key)}
					<section
						class="group"
						aria-labelledby="{uid}-g{gi}"
						data-testid="conflict-group"
						data-kind={g.kind}
					>
						<header>
							<h3 id="{uid}-g{gi}" class="title">
								{#if g.kindLabel}<span class="kind">{g.kindLabel}</span>{/if}
								<span class="name">{g.title}</span>
								{#if g.id}<code class="id">{g.id}</code>{/if}
							</h3>
							{#if g.title !== g.file}<p class="file">{S.inFile(g.file)}</p>{/if}
							{#if g.note}<p class="what">{g.note}</p>{/if}
						</header>
						{#each g.items as item (item.conflict.id)}
							<ConflictViewItem {flow} group={g} {item} />
						{/each}
					</section>
				{/each}
			</div>
			<div class="foot">
				{#if !flow.complete && n > 0}
					<p class="hint" id="{uid}-left" data-testid="conflict-left">
						{S.remaining(flow.remaining.length)}
					</p>
				{/if}
				<div class="buttons">
					{#if cs}
						<button type="button" data-testid="conflict-later" onclick={() => flow.later()}
							>{S.buttons.later}</button
						>
						<button
							type="button"
							class="primary"
							data-testid="conflict-apply"
							aria-disabled={flow.complete && !applying ? undefined : 'true'}
							aria-describedby={!flow.complete && n > 0 ? `${uid}-left` : undefined}
							onclick={apply}
							>{applying ? S.buttons.applying : S.buttons.apply(flow.complete ? n : null)}</button
						>
					{:else}
						<button type="button" data-testid="conflict-close" onclick={() => flow.close()}
							>{S.buttons.close}</button
						>
					{/if}
				</div>
			</div>
		{/if}
	</div>
</Sheet>

<style>
	.view {
		container: conflict / inline-size;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
	h3 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
		overflow-wrap: anywhere;
	}
	.header {
		font-size: var(--text-md);
	}
	h3:focus-visible,
	.note:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	p {
		margin: 0;
		line-height: var(--leading);
	}
	.hint,
	.file {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.note {
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-brass-deep);
		border-inline-start-width: 4px;
		border-radius: var(--radius-md);
		background: var(--color-brass-wash);
		color: var(--color-brass-ink);
		font-weight: 600;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
	}
	.said {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.groups {
		display: grid;
		gap: var(--space-4);
	}
	.group {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		min-inline-size: 0;
	}
	.group header {
		display: grid;
		gap: 2px;
	}
	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-1) var(--space-2);
	}
	.kind {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: uppercase;
	}
	.id {
		color: var(--color-text-muted);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		font-weight: 400;
	}
	.what {
		font-size: var(--text-xs);
	}
	/* Apply and Later stay at the foot of the sheet's scroll, whatever the groups above them take. */
	.foot {
		position: sticky;
		inset-block-end: calc(var(--sheet-foot) * -1);
		display: grid;
		gap: var(--space-2);
		margin: 0 calc(var(--space-4) * -1) calc(var(--sheet-foot) * -1);
		padding: var(--space-3) var(--space-4) var(--sheet-foot);
		border-block-start: 1px solid var(--color-border);
		background: var(--color-surface);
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
		cursor: not-allowed;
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
