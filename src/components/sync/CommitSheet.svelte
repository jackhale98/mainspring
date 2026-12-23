<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Commit sheet (phase-4.md 11.1, 18.9, 26; T14 part two): the check line and, above the message,
	the errors or warnings the commit is about, then the generated commit message, editable, the
	changed files, and Commit, which is enabled once the runner has checked the text
	(`SyncController.draft`). It is the shared modal bottom Sheet on every layout (full height on a
	phone), opened by `app.commitOpen`: from the panel's Commit, from Ctrl or Cmd+S, and from T16's
	"Commit merge". A lazy chunk, mounted by the status control. What it holds and does is
	lib/sync/commit-flow.svelte.ts (a draft for exactly the text it commits, taken again when the text
	moves; `modeOf` and `nextOf` in commit-view.ts); this draws it.

	The errors come first so that "Commit anyway" is pressed with them in view, also on a phone (18.9:
	the press is the confirmation). Commit and Cancel stay at the foot of the sheet's scroll.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import type { Detent } from '../../lib/inspector/detent';
	import type { AppState } from '../../lib/state/app.svelte';
	import { LayoutState } from '../../lib/state/layout.svelte';
	import { CommitFlow } from '../../lib/sync/commit-flow.svelte';
	import { bySeverity, rowsOf } from '../../lib/sync/review-view';
	import { commitStrings as C } from '../../lib/strings-commit';
	import { syncStrings as S } from '../../lib/strings-sync';
	import LazyMount from '../app/LazyMount.svelte';
	import Sheet from '../Sheet.svelte';
	import ReviewEdits from './ReviewEdits.svelte';
	import ReviewList from './ReviewList.svelte';

	interface Props {
		app: AppState;
		/** Gives the focus back to the control when the sheet has closed over nothing that has it. */
		restore?: (() => void) | undefined;
	}
	let { app, restore }: Props = $props();

	const uid = $props.id();
	const ids = { message: `${uid}-message`, hint: `${uid}-hint`, check: `${uid}-check` };
	const layout = new LayoutState();
	onMount(() => () => layout.dispose());
	const phone = $derived(layout.kind === 'phone');
	let detent = $state<Detent | undefined>('full');
	let primary: HTMLButtonElement | undefined = $state();

	// svelte-ignore state_referenced_locally
	const flow = new CommitFlow(app);
	// Each time it opens: a draft for the text now, and a watch on the workspace.
	$effect(() => {
		if (!app.commitOpen) return;
		detent = 'full';
		// Not tracked: starting reads and clears `commitAsk`, which must not start it again.
		untrack(() => flow.start());
		return () => flow.stop();
	});

	/** "Show the text changes": stays as it was chosen while the app is open. */
	let showText = $state(false);
	let textFailed = $state(false);
	$effect(() => {
		if (!showText) textFailed = false;
	});

	const close = () => (app.commitOpen = false);
	const mode = $derived(flow.mode);
	const warnings = $derived(flow.review ? bySeverity(flow.review.messages).warnings : []);
	const errors = $derived(flow.draft?.errors ?? []);
	const listed = $derived(mode.kind === 'anyway' || mode.kind === 'blocked');
	/** What the problem shows when the lists above do not already. */
	const problemErrors = $derived(flow.problem?.errors ?? []);

	/** "Back" in the question: the focus goes to Commit, which the question had replaced. */
	async function back(): Promise<void> {
		flow.back();
		await tick();
		primary?.focus();
	}
</script>

<Sheet
	open={app.commitOpen}
	side="bottom"
	title={flow.title}
	testid="commit-sheet"
	detent={phone ? detent : undefined}
	ondetent={(d) => (detent = d)}
	onclose={close}
	onleft={() => restore?.()}
>
	<div
		class="body"
		data-testid="commit-body"
		data-mode={mode.kind}
		data-step={flow.step}
		data-version={flow.draft?.version ?? ''}
	>
		{#if flow.step === 'ask' && flow.ask}
			{@const ask = flow.ask}
			<div class="ask" role="group" aria-label={C.ask.title} data-testid="commit-ask">
				<h3>{C.ask.title}</h3>
				{#if ask.errors.length > 0}<p>{C.ask.errors(ask.errors.length)}</p>
					<ReviewList {app} messages={ask.errors} kind="errors" onshow={close} />{/if}
				{#if ask.lossy.length > 0}<p>{C.ask.lossy(ask.lossy)}</p>{/if}
				<div class="buttons">
					<!-- svelte-ignore a11y_autofocus -->
					<button type="button" autofocus onclick={back}>{C.buttons.back}</button>
					<button
						type="button"
						class="primary"
						aria-disabled={flow.draft === null ? 'true' : undefined}
						onclick={() => flow.draft && flow.send(true, true)}>{C.buttons.anyway}</button
					>
				</div>
			</div>
		{:else}
			<p
				class="check"
				id={ids.check}
				role="status"
				data-testid="commit-check"
				data-state={mode.kind}
			>
				{flow.checkLine}
			</p>
			{#if flow.gone}
				<p class="problem" role="alert" data-testid="commit-gone">{C.gone}</p>
			{/if}
			{#if listed && errors.length > 0}
				<ReviewList {app} messages={errors} kind="errors" onshow={close} />
			{:else if mode.kind === 'review'}
				<ReviewList
					{app}
					messages={warnings}
					kind="warnings"
					intro={S.review.warningsIntro}
					onshow={close}
				/>
				{#if flow.review}<ReviewEdits
						rows={rowsOf(flow.review.edits)}
						place={app.sync?.location.kind === 'folder' ? 'folder' : 'github'}
					/>{/if}
			{/if}
			{#if flow.renewed}<p class="hint" role="status" data-testid="commit-renewed">
					{C.renewed}
				</p>{/if}
			<div class="field">
				<label for={ids.message}>{C.message}</label>
				<textarea
					id={ids.message}
					bind:value={flow.message}
					oninput={() => flow.edit()}
					rows={phone ? 7 : 9}
					spellcheck="true"
					autocomplete="off"
					aria-describedby={ids.hint}
					disabled={flow.draft === null || mode.kind === 'nothing'}></textarea>
				<p class="hint" id={ids.hint}>{C.messageHint}</p>
			</div>
			{#if flow.draft && flow.draft.closable.length > 0}
				<div class="closes" data-testid="commit-closes">
					{#each flow.draft.closable as c (c.number)}
						<label
							><input
								type="checkbox"
								checked={flow.closes(c.number)}
								aria-describedby="{uid}-closes"
								onchange={(e) => flow.close(c.number, e.currentTarget.checked)}
							/>{C.closes(c.number, c.task)}</label
						>
					{/each}
					<p class="hint" id="{uid}-closes">{C.closesHint}</p>
				</div>
			{/if}
			{#if flow.draft}
				<div class="files" data-testid="commit-files">
					<div class="files-head">
						<h3>{C.files}</h3>
						{#if flow.draft.files.length > 0}
							<button
								type="button"
								class="text"
								aria-expanded={showText}
								data-action="text-changes"
								onclick={() => (showText = !showText)}>{showText ? C.hideText : C.showText}</button
							>
						{/if}
					</div>
					{#if showText && !textFailed && flow.draft.files.length > 0}
						<LazyMount
							when
							load={() => import('./TextDiff.svelte')}
							props={{ files: flow.draft.texts }}
							onfail={() => (textFailed = true)}
						/>
					{:else}
						<ul>
							{#each flow.draft.files as f (f)}<li>{f}</li>{/each}
						</ul>
						{#if showText}<p class="hint" role="status">{C.textFailed}</p>{/if}
					{/if}
					{#if flow.draft.readded.length > 0}
						<p class="hint" data-testid="commit-readded">{C.readded(flow.draft.readded)}</p>
					{/if}
				</div>
			{/if}
			{#if flow.problem}
				<div class="problem" role="alert" data-testid="commit-problem">
					<p>{flow.problem.text}</p>
					{#if problemErrors.length > 0 && !listed}
						<ReviewList {app} messages={problemErrors} kind="errors" onshow={close} />
					{/if}
					{#if flow.problem.reconnect}
						<button type="button" onclick={() => flow.reconnect()}>{C.buttons.reconnect}</button>
					{/if}
				</div>
			{/if}
			<div class="buttons foot">
				<button type="button" onclick={close}>{C.buttons.cancel}</button>
				{#if mode.kind !== 'blocked'}
					<button
						bind:this={primary}
						type="button"
						class="primary"
						data-testid="commit-button"
						aria-disabled={flow.enabled ? undefined : 'true'}
						aria-describedby={ids.check}
						onclick={() => flow.enabled && flow.send(mode.kind === 'review')}>{flow.label}</button
					>
				{/if}
			</div>
		{/if}
	</div>
</Sheet>

<style>
	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
	.field {
		display: grid;
		gap: var(--space-1);
	}
	label,
	h3 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
	}
	.closes label {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-control);
		font-weight: 400;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.closes input {
		flex: none;
		inline-size: 1.125rem;
		block-size: 1.125rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.closes input:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.closes label {
			min-block-size: var(--size-tap);
		}
	}
	textarea {
		inline-size: 100%;
		box-sizing: border-box;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
		line-height: var(--leading);
		resize: vertical;
	}
	textarea:disabled {
		opacity: 0.6;
	}
	textarea:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.files {
		display: grid;
		gap: var(--space-1);
	}
	.files-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0 var(--space-3);
	}
	button.text {
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	ul {
		display: grid;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
		font-family: var(--font-mono);
		font-size: var(--text-xs);
	}
	li {
		overflow-wrap: anywhere;
	}
	.check,
	.problem p,
	.ask p {
		margin: 0;
		line-height: var(--leading);
	}
	.check {
		font-weight: 600;
	}
	.check[data-state='anyway'],
	.check[data-state='blocked'] {
		color: var(--color-ruby-ink);
	}
	.problem,
	.ask {
		display: grid;
		gap: var(--space-2);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	/* Commit and Cancel stay at the foot of the sheet's scroll, whatever the errors above them take. */
	.buttons.foot {
		position: sticky;
		inset-block-end: calc(var(--sheet-foot) * -1);
		margin: 0 calc(var(--space-4) * -1) calc(var(--sheet-foot) * -1);
		padding: var(--space-3) var(--space-4) var(--sheet-foot);
		border-block-start: 1px solid var(--color-border);
		background: var(--color-surface);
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
</style>
