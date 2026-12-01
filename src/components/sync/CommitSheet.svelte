<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Commit sheet (phase-4.md 11.1, 18.9, 26; T14 part two): the generated commit message, editable,
	the changed files, the line that says whether the plan schedules, and Commit, which is enabled once
	the runner has checked the text (`SyncController.draft`). It is the shared modal bottom Sheet on every
	layout (full height on a phone), opened by `app.commitOpen`: from the panel's Commit, from Ctrl or
	Cmd+S, and from T16's "Commit merge". A lazy chunk, mounted by the status control.

	What the button is (lib/sync/commit-view.ts `modeOf`):
	- Commit, or Commit merge for a merge not yet written;
	- Commit anyway when the plan has engine errors (18.9): the errors are listed above it, naming
	  what is committed; a file with bytes that are not UTF-8 asks too (18.11), in the sheet;
	- none for a merge that does not schedule: the errors are listed with "Show in text", and nothing
	  overrides it;
	- Accept the warnings and commit, one tap, for a merge with warnings neither side had (26), with
	  the warnings and what each side changed above it.
	What a commit came to is `nextOf`: done or queued (the sheet closes and says it), a question, a
	block, conflicts (the conflict view, T16, is opened through `app.conflictOpen`), or a failure in
	words. Nothing here changes the text or the schedule.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { Detent } from '../../lib/inspector/detent';
	import type { AppState } from '../../lib/state/app.svelte';
	import { LayoutState } from '../../lib/state/layout.svelte';
	import { messageText } from '../../lib/sync/commit-message';
	import { modeOf, nextOf, type CloseResult } from '../../lib/sync/commit-view';
	import { bySeverity, rowsOf } from '../../lib/sync/review-view';
	import type { CommitDraft, MergeReview } from '../../lib/sync/types';
	import type { TjpDiagnostic } from '../../lib/tjp/diagnostics-types';
	import { commitStrings as C } from '../../lib/strings-commit';
	import { syncStrings as S } from '../../lib/strings-sync';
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

	let draft = $state.raw<CommitDraft | null>(null);
	let message = $state('');
	let step = $state<'edit' | 'sending' | 'ask'>('edit');
	let ask = $state.raw<{
		errors: readonly TjpDiagnostic[];
		lossy: readonly string[];
	} | null>(null);
	let problem = $state.raw<{
		text: string;
		errors?: readonly TjpDiagnostic[];
		reconnect?: boolean;
	} | null>(null);
	/** A review that a commit answered with, until the controller's own is there. */
	let answered = $state.raw<MergeReview | null>(null);
	let opened = 0;

	const review = $derived(app.sync?.review ?? answered);
	const mode = $derived(modeOf(draft, review));
	const title = $derived(draft?.merge ? C.titleMerge : C.title);
	const warnings = $derived(review ? bySeverity(review.messages).warnings : []);
	const sending = $derived(step === 'sending');

	// Each time it opens: the draft for the text now.
	$effect(() => {
		if (!app.commitOpen) return;
		const c = untrack(() => app.sync);
		const mine = ++opened;
		draft = null;
		message = '';
		step = 'edit';
		ask = null;
		problem = null;
		answered = null;
		detent = 'full';
		if (!c) {
			app.commitOpen = false;
			return;
		}
		const abort = new AbortController();
		void c.draft(abort.signal).then((d) => {
			if (abort.signal.aborted || mine !== opened) return;
			if (d === null) {
				app.commitOpen = false;
				return;
			}
			draft = d;
			message = messageText(d.message);
		});
		return () => abort.abort();
	});

	function close(): void {
		app.commitOpen = false;
	}

	function say(r: CloseResult): void {
		const D = C.done;
		const text =
			r === 'committed'
				? D.committed
				: r === 'nothing'
					? D.nothing
					: r === 'merged'
						? D.merged
						: D.queued[r.slice('queued-'.length) as keyof typeof D.queued];
		app.edits?.say(text);
	}

	/** Commit (or, answered a question, Commit anyway): the controller's save, then what it came to. */
	async function send(anyway: boolean): Promise<void> {
		const c = app.sync;
		const d = draft;
		if (!c || !d || step === 'sending') return;
		const mine = opened;
		const shownMode = mode;
		step = 'sending';
		problem = null;
		const text = message.trim() === '' ? undefined : message;
		const o = await c.save({
			...(text === undefined ? {} : { message: text }),
			...(anyway ? { anyway: true } : {}),
		});
		if (mine !== opened || !app.commitOpen) return;
		const next = nextOf(o, { mode: shownMode, version: d.version }, anyway);
		step = 'edit';
		switch (next.kind) {
			case 'close':
				close();
				say(next.result);
				return;
			case 'again':
				return send(true);
			case 'ask':
				ask = { errors: next.errors, lossy: next.lossy };
				step = 'ask';
				return;
			case 'blocked':
				problem = { text: C.check.blocked(Math.max(next.errors.length, 1)), errors: next.errors };
				return;
			case 'review':
				answered = next.review;
				return;
			case 'conflict':
				close();
				app.conflictOpen = true;
				return;
			case 'access':
				problem = { text: C.problem.access[next.access], reconnect: next.access !== 'denied' };
				return;
			case 'failed':
				problem = { text: C.problem.failed[next.error.kind] };
				return;
		}
	}

	/** Reconnect, inside the tap (a folder's permission needs it). */
	async function reconnect(): Promise<void> {
		const c = app.sync;
		if (!c || sending) return;
		step = 'sending';
		const o = await c.reconnect();
		step = 'edit';
		problem =
			o.kind === 'needs-access' ? { text: C.problem.access[o.access], reconnect: true } : null;
	}

	const checkLine = $derived(
		mode.kind === 'checking'
			? C.check.checking
			: mode.kind === 'nothing'
				? C.check.nothing
				: mode.kind === 'blocked'
					? C.check.blocked(mode.errors)
					: mode.kind === 'anyway'
						? C.check.errors(mode.errors)
						: C.check.ok,
	);
	const label = $derived(
		sending
			? C.buttons.sending
			: mode.kind === 'anyway'
				? C.buttons.anyway
				: mode.kind === 'review'
					? C.buttons.accept(mode.warnings)
					: mode.kind === 'ready' && mode.merge
						? C.buttons.merge
						: C.buttons.commit,
	);
	/** Commit waits for the check, and has nothing to do for a block or an empty commit. */
	const enabled = $derived(
		!sending && (mode.kind === 'ready' || mode.kind === 'anyway' || mode.kind === 'review'),
	);
</script>

<Sheet
	open={app.commitOpen}
	side="bottom"
	{title}
	testid="commit-sheet"
	detent={phone ? detent : undefined}
	ondetent={(d) => (detent = d)}
	onclose={close}
	onleft={() => restore?.()}
>
	<div class="body" data-testid="commit-body" data-mode={mode.kind} data-step={step}>
		{#if step === 'ask' && ask}
			<div class="ask" role="group" aria-label={C.ask.title} data-testid="commit-ask">
				<h3>{C.ask.title}</h3>
				{#if ask.errors.length > 0}<p>{C.ask.errors(ask.errors.length)}</p>
					<ReviewList {app} messages={ask.errors} kind="errors" onshow={close} />{/if}
				{#if ask.lossy.length > 0}<p>{C.ask.lossy(ask.lossy)}</p>{/if}
				<div class="buttons">
					<!-- svelte-ignore a11y_autofocus -->
					<button type="button" autofocus onclick={() => (step = 'edit')}>{C.buttons.back}</button>
					<button type="button" class="primary" onclick={() => send(true)}
						>{C.buttons.anyway}</button
					>
				</div>
			</div>
		{:else}
			<div class="field">
				<label for={ids.message}>{C.message}</label>
				<textarea
					id={ids.message}
					bind:value={message}
					rows={phone ? 7 : 6}
					spellcheck="true"
					autocomplete="off"
					aria-describedby={ids.hint}
					disabled={draft === null}></textarea>
				<p class="hint" id={ids.hint}>{C.messageHint}</p>
			</div>
			{#if draft}
				<div class="files" data-testid="commit-files">
					<h3>{C.files}</h3>
					<ul>
						{#each draft.files as f (f)}<li>{f}</li>{/each}
					</ul>
					{#if draft.readded.length > 0}
						<p class="hint" data-testid="commit-readded">{C.readded(draft.readded)}</p>
					{/if}
				</div>
			{/if}
			<p
				class="check"
				id={ids.check}
				role="status"
				data-testid="commit-check"
				data-state={mode.kind}
			>
				{checkLine}
			</p>
			{#if draft && (mode.kind === 'anyway' || mode.kind === 'blocked') && draft.errors.length > 0}
				<ReviewList {app} messages={draft.errors} kind="errors" onshow={close} />
			{:else if mode.kind === 'review'}
				<ReviewList
					{app}
					messages={warnings}
					kind="warnings"
					intro={S.review.warningsIntro}
					onshow={close}
				/>
				{#if review}<ReviewEdits
						rows={rowsOf(review.edits)}
						place={app.sync?.location.kind === 'folder' ? 'folder' : 'github'}
					/>{/if}
			{/if}
			{#if problem}
				<div class="problem" role="alert" data-testid="commit-problem">
					<p>{problem.text}</p>
					{#if problem.errors && problem.errors.length > 0 && mode.kind !== 'anyway' && mode.kind !== 'blocked'}
						<ReviewList {app} messages={problem.errors} kind="errors" onshow={close} />
					{/if}
					{#if problem.reconnect}
						<button type="button" onclick={reconnect}>{C.buttons.reconnect}</button>
					{/if}
				</div>
			{/if}
			<div class="buttons foot">
				<button type="button" onclick={close}>{C.buttons.cancel}</button>
				{#if mode.kind !== 'blocked'}
					<button
						type="button"
						class="primary"
						data-testid="commit-button"
						aria-disabled={enabled ? undefined : 'true'}
						aria-describedby={ids.check}
						onclick={() => enabled && send(mode.kind === 'review')}>{label}</button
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
		inset-block-end: calc(var(--space-6) * -1);
		margin: 0 calc(var(--space-4) * -1) calc(var(--space-6) * -1);
		padding: var(--space-3) var(--space-4) var(--space-6);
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
