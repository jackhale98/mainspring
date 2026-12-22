<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What the Sync panel says and offers (phase-4.md 11.1; T14), in the popover and in the bottom
	sheet: what the state means in one plain sentence, where the plan lives (the location line), when
	it was last kept, and the buttons the state calls for (`actionsOf`, lib/sync/panel.ts):

	- T4's: "Copy the text" for changes the store refused, "Open here instead" for a tab that does not
	  hold the plan (lib/state/plan-actions.ts);
	- the provider's (T14 part two), from the same `app.sync` controller that `statusOf` reads: Save
	  (a folder), Commit… (GitHub: the Commit sheet, `app.commitOpen`), Sync (a folder: check it),
	  Reconnect (access), Resolve conflicts… (T16's view, `app.conflictOpen`) and, for a merge with
	  new warnings, Accept and commit (one tap, 26). A merge with a new error lists the errors with
	  "Show in text" and offers no commit (18.9);
	- the queue of commits waiting to be sent, each with Discard, which asks first (SyncQueue.svelte);
	- T15's file buttons: Save to folder… (a plan only in this browser, where folders exist) and
	  Export plan files.

	While the controller works the buttons stay, but ask nothing (`aria-disabled`, so that the focus
	stays on the one pressed). What a tap came to is said under them in a polite live region.
	A plan on GitHub has two rows under where it lives (T42): its branch and its past versions, whose lists
	(PlanLists.svelte, lazy) take the panel's place until Back, in its header (SyncPanel.svelte).
	The Settings… button (T17) is last.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { copyOpenText, openHere, type Copied } from '../../lib/state/plan-actions';
	import { onMount } from 'svelte';
	import { capabilities } from '../../lib/state/plan-chooser';
	import {
		actionsOf,
		fileActionsOf,
		formatKept,
		keptOf,
		locationLine,
		reconnectLabel,
		resultNote,
		savingLine,
		sentenceOf,
		type PanelAction,
	} from '../../lib/sync/panel';
	import { bySeverity, rowsOf } from '../../lib/sync/review-view';
	import { saveFolder } from '../../lib/sync/save-key';
	import { locationOf, statusOf } from '../../lib/sync/shown';
	import { viewOf } from '../../lib/sync/status-view';
	import type { SyncOutcome } from '../../lib/sync/types';
	import type { TjpDiagnostic } from '../../lib/tjp/diagnostics-types';
	import { storageStrings } from '../../lib/strings-storage';
	import { syncStrings as S } from '../../lib/strings-sync';
	import LazyMount from '../app/LazyMount.svelte';
	import ReviewEdits from './ReviewEdits.svelte';
	import ReviewList from './ReviewList.svelte';
	import SyncQueue from './SyncQueue.svelte';

	interface Props {
		app: AppState;
		/** Closes the panel (the Commit sheet and "Show in text" uncover the page). */
		close?: (() => void) | undefined;
		/** The panel is showing: closed, it goes back from a list to its own content. */
		open?: boolean;
		/** A plan on GitHub: its branches or past versions (T42) take the panel's place while open. */
		list?: 'branches' | 'versions' | null;
	}
	let { app, close, open = true, list = $bindable(null) }: Props = $props();
	const N = storageStrings.notice;

	let listFailed = $state(false);
	const github = $derived.by(() => {
		const l = locationOf(app);
		return l.kind === 'github' ? l : null;
	});
	$effect(() => {
		if (!open || !github) list = null;
	});
	const s = $derived(statusOf(app));
	const v = $derived(viewOf(s));
	const place = $derived(locationOf(app).kind);
	const kept = $derived(keptOf(s));
	const actions = $derived(actionsOf(s, app.readOnly, place));
	const caps = capabilities();
	/** Save to… and Export (T15): the same two as the chooser's, their pickers open from the click. */
	const files = $derived(fileActionsOf(locationOf(app), app.readOnly, caps));
	// The chunks behind them load now, so that a picker or the share sheet is reached in the tap.
	onMount(() => app.warmFiles());
	let copied = $state<Copied | null>(null);
	let busy = $state(false);

	// What the controller is doing; the buttons it had stay while it works.
	let resting = $state.raw<readonly PanelAction[]>([]);
	$effect(() => {
		if (s.kind !== 'working') resting = actions;
	});
	let tapping = $state(false);
	const working = $derived(s.kind === 'working' || tapping);
	const shown = $derived(s.kind === 'working' ? resting : actions);
	let note = $state('');
	/** Where the focus goes when what it was on is gone (the queue's last row). */
	let stateLine: HTMLElement | undefined = $state();

	/** What Reconnect needs: the folder's permission or the account's sign-in. */
	const access = $derived(
		s.kind === 'needs-access' ? s.access : place === 'folder' ? 'prompt' : 'signed-out',
	);

	function labelOf(a: PanelAction): string {
		switch (a) {
			case 'save':
				return S.actions.save;
			case 'commit':
				return S.actions.commit;
			case 'sync':
				return place === 'folder' ? S.actions.sync.folder : S.actions.sync.github;
			case 'reconnect':
				return reconnectLabel(access);
			case 'resolve':
				return S.actions.resolve(s.kind === 'conflict' ? s.conflicts : 1);
			case 'accept-review':
				return S.actions.acceptReview(s.kind === 'review' ? s.warnings : 1);
			default:
				return '';
		}
	}

	/** One tap: runs `f` (called at once, inside the click), then says what it came to. */
	async function tap(
		kind: 'save' | 'sync' | 'reconnect',
		f: () => Promise<SyncOutcome | null>,
	): Promise<void> {
		if (working) return;
		tapping = true;
		note = '';
		try {
			const o = await f();
			note = (o && resultNote(o, place === 'folder' ? 'folder' : 'github', kind)) ?? '';
		} finally {
			tapping = false;
		}
	}

	function act(a: PanelAction): void {
		const c = app.sync;
		if (!c) return;
		switch (a) {
			case 'save':
				void tap('save', () => saveFolder(app));
				break;
			case 'sync':
				void tap('sync', () => c.sync());
				break;
			case 'reconnect':
				void tap('reconnect', () => c.reconnect());
				break;
			case 'accept-review':
				void tap('save', async () => {
					const o = await c.save({ anyway: true });
					// A file with bytes that are not UTF-8 asks first (18.11): the sheet does that.
					if (o.kind === 'confirm') {
						app.commitAsk = { errors: o.errors, lossy: o.lossy };
						app.commitOpen = true;
						close?.();
					}
					return o;
				});
				break;
			case 'commit':
				app.commitOpen = true;
				close?.();
				break;
			case 'resolve':
				app.conflictOpen = true;
				close?.();
				break;
		}
	}

	async function take(): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await openHere(app);
		} finally {
			busy = false;
		}
	}

	// A merge that does not schedule: its engine errors, as the Commit sheet would list them.
	let errors = $state.raw<readonly TjpDiagnostic[]>([]);
	$effect(() => {
		const c = app.sync;
		if (s.kind !== 'blocked' || !c) {
			errors = [];
			return;
		}
		const abort = new AbortController();
		void c.draft(abort.signal).then((d) => {
			if (!abort.signal.aborted) errors = d?.errors ?? [];
		});
		return () => abort.abort();
	});
	const review = $derived(app.sync?.review ?? null);
	const warnings = $derived(review ? bySeverity(review.messages).warnings : []);
	const edits = $derived(review ? rowsOf(review.edits) : []);
	const other = $derived(place === 'folder' ? 'folder' : 'github');
</script>

{#if list && github}
	<LazyMount
		when
		load={() => import('./PlanLists.svelte')}
		props={{ app, view: list, location: github, close }}
		onfail={() => {
			list = null;
			listFailed = true;
		}}
	/>
{/if}
<div
	class="body"
	data-testid="sync-panel-body"
	data-kind={s.kind}
	data-tone={v.tone}
	hidden={list !== null && github !== null}
>
	<p class="state" tabindex="-1" bind:this={stateLine}>{sentenceOf(s, place)}</p>
	<dl>
		<!-- A sample is not stored anywhere yet: the sentence says where its copy will be. -->
		{#if s.kind !== 'sample'}
			<dt>{S.where}</dt>
			<dd data-testid="sync-location">{locationLine(locationOf(app))}</dd>
		{/if}
		{#if s.kind !== 'past' && savingLine(locationOf(app))}
			<dt>{S.saving}</dt>
			<dd data-testid="sync-saving">{savingLine(locationOf(app))}</dd>
		{/if}
		{#if kept}
			<dt>{S.lastKept}</dt>
			<dd>{kept.at === null ? S.notYet : formatKept(kept.at, Date.now())}</dd>
		{/if}
	</dl>
	{#if github}
		<div class="lists" data-testid="sync-lists">
			{#snippet row(id: 'branches' | 'versions', label: string, value: string)}
				<button
					type="button"
					class="row"
					data-list={id}
					onclick={() => {
						listFailed = false;
						list = id;
					}}
					><span>{label}</span><span class="value">{value}</span><span aria-hidden="true">›</span
					></button
				>
			{/snippet}
			{@render row('branches', S.branch, github.branch)}
			{@render row('versions', S.pastVersions, '')}
			{#if listFailed}<p class="note" role="alert">{S.prepareFailed}</p>{/if}
		</div>
	{/if}
	{#if s.kind === 'blocked' && errors.length > 0}
		<ReviewList {app} messages={errors} kind="errors" intro={S.review.errorsIntro} onshow={close} />
	{:else if s.kind === 'review' && warnings.length > 0}
		<ReviewList
			{app}
			messages={warnings}
			kind="warnings"
			intro={S.review.warningsIntro}
			onshow={close}
		/>
	{/if}
	{#if shown.length > 0}
		<div class="actions" data-testid="sync-actions">
			{#each shown as a, i (a)}
				{#if a === 'copy-text'}
					<button type="button" onclick={async () => (copied = await copyOpenText(app))}
						>{copied?.path !== app.activeFile
							? N.copyText
							: copied.ok
								? N.copied
								: N.copyFailed}</button
					>
				{:else if a === 'open-here'}
					<button type="button" class="primary" disabled={busy} onclick={take}>{N.openHere}</button>
				{:else}
					<button
						type="button"
						data-action={a}
						class:primary={i === 0 && a !== 'sync'}
						aria-disabled={working ? 'true' : undefined}
						onclick={() => act(a)}>{labelOf(a)}</button
					>
				{/if}
			{/each}
		</div>
	{/if}
	<p class="note" role="status" data-testid="sync-note">{note}</p>
	{#if (s.kind === 'blocked' || s.kind === 'review') && edits.length > 0}
		<ReviewEdits rows={edits} place={other} />
	{/if}
	<SyncQueue {app} onnote={(t) => (note = t)} onempty={() => stateLine?.focus()} />
	<div class="actions" data-testid="sync-files">
		{#each files as f (f)}
			<!-- Straight from the click: the folder picker or the share sheet needs the tap (plan-chooser.ts). -->
			<!-- Save to GitHub… needs no chunk first: it opens the sheet, which loads its own (T15). -->
			{@const cold = f !== 'save-to-github' && app.filesLoad !== 'ready'}
			<button
				type="button"
				data-action={f}
				class:blocked={cold}
				aria-disabled={cold ? 'true' : undefined}
				aria-describedby={cold ? 'sync-files-note' : undefined}
				onclick={() => {
					if (f === 'save-to-github') {
						app.githubAsk = { mode: 'save' };
						close?.();
					} else
						void (cold ? app.warmFiles() : f === 'save-to' ? app.saveToFolder() : app.exportPlan());
				}}
				>{f === 'save-to'
					? S.saveTo
					: f === 'save-to-github'
						? S.saveToGitHub
						: S.exportPlan}</button
			>
		{/each}
	</div>
	{#if app.filesLoad !== 'ready'}
		<p class="note" id="sync-files-note">
			{app.filesLoad === 'failed' ? S.prepareFailed : S.preparing}
		</p>
	{/if}
	<!-- The Settings sheet (T17): offline, storage, install, updates, folder plans, GitHub accounts. -->
	<div class="actions" data-testid="sync-settings-row">
		<button
			type="button"
			data-testid="sync-settings"
			aria-haspopup="dialog"
			onclick={() => {
				app.settingsOpen = true;
				close?.();
			}}>{S.settings}</button
		>
	</div>
</div>

<style>
	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
	.body[hidden] {
		display: none;
	}
	.lists {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	button.row {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		border-color: transparent;
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		text-align: start;
	}
	button.row:hover {
		background: var(--color-row-hover);
	}
	.value {
		flex: 1;
		min-inline-size: 0;
		overflow: hidden;
		color: var(--color-text-muted);
		font-weight: 400;
		text-align: end;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.state {
		margin: 0;
		line-height: var(--leading);
	}
	.state:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: var(--space-1) var(--space-4);
		margin: 0;
	}
	dt {
		color: var(--color-text-muted);
	}
	dd {
		margin: 0;
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.actions {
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
	button.primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button.primary:hover:not(:disabled):not([aria-disabled='true']) {
		background: var(--color-accent-hover);
	}
	.note {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	/* Empty, it is still a live region, but takes no room. */
	.note:empty {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	button.blocked {
		opacity: 0.65;
		cursor: progress;
	}
	button:disabled,
	button[aria-disabled='true'] {
		opacity: 0.6;
		cursor: progress;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
