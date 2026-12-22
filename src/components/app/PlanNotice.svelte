<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The notice under the top bar about where the open plan is kept (phase-4.md 7.1, 9.4), on every
	layout:
	- read-only, because another tab has the plan (`elsewhere`: it was open there first; `taken`: it
	  was taken over there), with "Open here instead", which takes it into this tab;
	- another tab took the plan before this one had stored its latest changes (`refused`, T4
	  re-check N1): they stay on screen, read-only; "Copy the text" puts the open file's text on the
	  clipboard (export is T5's), and "Open here instead" asks first, since it drops them;
	- the last plan could not be opened (the store or the keeper chunk failed, or the plan is
	  damaged): a sample is open meanwhile, and Try again opens the plan (T4 review H2, M2). A
	  browser remembers a failed import, so after a failed try the button reloads the page, which
	  opens the last plan again (the pointer was left alone);
	- the browser cleared the plans it kept (the eviction marker, 9.4), until dismissed;
	- changes the store refused for another reason (full, blocked or not usable, 8.1 #8: `unkept`; a
	  plan not changed yet has nothing to lose, and a plan that could not be opened says that): they are
	  only in this tab. The sync status control says so too, but under 1360 px its label is an icon
	  alone, so the one state where data is at risk is always said in words here;
	"Which plan?" (18.22) and the question about files that are not UTF-8 (18.11) are dialogs of their
	own (FilesQuestions.svelte, T15), not notices.
	A lazy chunk: App.svelte mounts it the first time one of them applies. The control (T14) says
	where the open plan is kept; the Sync panel offers the same actions (`plan-actions.ts`).

	The same chunk mounts Settings and the one install hint (T17: components/storage/SettingsHost.svelte,
	whose own chunk loads when Settings is asked for, or for the hint after the first result of a
	visit after plans were kept, unless it was ended or the app is installed: `AppPwa.hintMay`), so that a
	first load holds no mount of its own for them (phase-4.md 27: the first-load caps are tripwires,
	and this chunk is already where the notice slot's lazy pieces start).
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { copyOpenText, openHere, type Copied } from '../../lib/state/plan-actions';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
	import { strings } from '../../lib/strings';
	import { storageStrings } from '../../lib/strings-storage';
	import LazyMount from './LazyMount.svelte';

	interface Props {
		app: AppState;
		/** Passed on to Settings (its Updates section). */
		updates?: AppUpdates | undefined;
	}
	let { app, updates }: Props = $props();
	const S = storageStrings.notice;

	const k = $derived(app.keeping);
	const refused = $derived(k.keep.kind === 'failed' && k.keep.error.kind === 'not-owner');
	const kind = $derived(
		refused
			? 'refused'
			: k.keep.kind === 'failed' && app.unkept
				? 'failed'
				: app.readOnly && !app.past
					? app.heldElsewhere !== null
						? 'elsewhere'
						: 'taken'
					: k.unopened !== null
						? 'unopened'
						: k.cleared
							? 'cleared'
							: null,
	);
	let busy = $state(false);
	/** Try again failed: the next press reloads the page instead. */
	let tried = $state(false);
	/** The file whose text "Copy the text" copied (or failed to), and how that went. */
	let copied = $state<Copied | null>(null);
	/** The Settings chunk failed while only the hint wanted it: not tried again for the hint. */
	let hintFailed = $state(false);

	/** "Open here instead" takes the open plan; Try again opens the one that could not be opened. */
	async function open(retry: string | null): Promise<void> {
		if (busy || (retry === null && !app.storedId)) return;
		busy = true;
		try {
			await (retry === null ? openHere(app) : app.openStored(retry));
		} finally {
			busy = false;
		}
	}
</script>

<!-- Settings and the install hint (T17). -->
<LazyMount
	when={app.settingsOpen || (app.pwa.hintMay && !hintFailed)}
	load={() => import('../storage/SettingsHost.svelte')}
	props={{ app, updates }}
	onfail={() => {
		// Only an asked-for Settings says it failed; asking again tries the import again (T17 review).
		hintFailed = true;
		if (app.settingsOpen) {
			app.settingsOpen = false;
			app.edits?.say(strings.keep.loadFailed, true);
		}
	}}
/>
<!-- The bar over a past version (T42). Without its chunk there is no way back in it: the plan opens. -->
{#if app.past}
	{@const past = app.past}
	<LazyMount
		when
		load={() => import('../sync/VersionBar.svelte')}
		props={{ app, past }}
		id={past}
		onfail={() => void app.openStored(past.of)}
	/>
{/if}
{#if kind}
	<div class="notice" role="status" data-testid="plan-notice" data-kind={kind}>
		<p>{S[kind]}</p>
		{#if kind === 'refused' || kind === 'failed'}
			<button type="button" onclick={async () => (copied = await copyOpenText(app))}
				>{copied?.path !== app.activeFile
					? S.copyText
					: copied.ok
						? S.copied
						: S.copyFailed}</button
			>
		{/if}
		{#if kind === 'elsewhere' || kind === 'taken' || kind === 'refused'}
			<button type="button" class="primary" disabled={busy} onclick={() => open(null)}
				>{S.openHere}</button
			>
		{:else if kind === 'unopened'}
			<button
				type="button"
				class="primary"
				disabled={busy}
				onclick={() => {
					if (tried) void app.reloadPage();
					else void open(k.unopened).then(() => (tried = k.unopened !== null));
				}}>{tried ? S.reload : S.retry}</button
			>
		{:else if kind === 'cleared'}
			<button type="button" onclick={() => (k.cleared = false)}>{S.dismiss}</button>
		{/if}
	</div>
{/if}

<style>
	.notice {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-4);
		margin-block-end: var(--gap-panel);
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
		border-radius: 14px;
		background: var(--color-brass-wash);
		box-shadow: var(--shadow-chip);
		color: var(--color-brass-ink);
		font-size: var(--text-sm);
	}
	p {
		flex: 1 1 16rem;
		margin: 0;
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
	button.primary:hover:not(:disabled) {
		background: var(--color-accent-hover);
	}
	button:disabled {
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
