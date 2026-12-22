<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Settings (phase-4.md 9.1, 9.2, 9.4, 11.1, 18.6, 18.21, 28, 29; T17): the shared modal bottom Sheet on
	every layout (centred on a desktop, full height on a tablet and a phone, as the Commit and GitHub
	sheets are), open while `app.settingsOpen` is set: from the Sync panel's Settings… and the app's
	details. A lazy chunk, mounted by App.svelte. What it holds and does is lib/state/settings.svelte.ts
	and lib/app/settings-view.ts; the accounts are T15's (`SignInState`, SettingsAccounts.svelte).
	Sections, each with its own heading, in the order a person needs them:

	- **Offline**, only where a service worker can run: "Ready to work offline", "Getting ready…" or
	  "Not available offline yet" (`app.pwa`).
	- **Text editor**: the text size (T29), with a line of the plan's text at that size.
	- **Keyboard shortcuts**, not on a phone: letters on their own on or off, and the list of all.
	- **Storage**: whether the browser keeps it, usage over quota, and a line on what is kept where.
	- **Install**: "Install app" (Chromium) or the Add to Home Screen steps (iOS); nothing once installed.
	- **Updates**: the version, "Check for updates" and Reload (which stores what autosave holds first).
	- **Folder plans**, only where folders exist: "Save to the folder automatically", off by default.
	- **GitHub**: the accounts signed in on this device, each with Sign out.
-->
<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { buildLabel } from '../../lib/app/build';
	import { formatBytes, installMode, offlineState, persistKey } from '../../lib/app/settings-view';
	import type { Detent } from '../../lib/inspector/detent';
	import type { AppState } from '../../lib/state/app.svelte';
	import { SignInState } from '../../lib/state/github-signin.svelte';
	import { LayoutState } from '../../lib/state/layout.svelte';
	import { editorSizes, type EditorSize } from '../../lib/state/editor-size';
	import { capabilities, pageEnv } from '../../lib/state/plan-chooser';
	import { SettingsState } from '../../lib/state/settings.svelte';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
	import { sitePath } from '../../lib/site-path';
	import { strings } from '../../lib/strings';
	import { settingsStrings as S } from '../../lib/strings-settings';
	import { appKeys } from '../../lib/state/app-keys.svelte';
	import { keysStrings as K } from '../../lib/strings-keys';
	import LetterKeys from '../app/LetterKeys.svelte';
	import Sheet from '../Sheet.svelte';
	import SettingsAccounts from './SettingsAccounts.svelte';
	import SettingsInstall from './SettingsInstall.svelte';

	interface Props {
		app: AppState;
		/** This app's build and whether a newer one is deployed (ADR-0012). */
		updates?: AppUpdates | undefined;
		/** Gives the focus back to the control that opened the sheet when it has closed over nothing that has it. */
		restore?: (() => void) | undefined;
	}
	let { app, updates, restore }: Props = $props();

	const uid = $props.id();
	const layout = new LayoutState();
	onMount(() => () => {
		layout.dispose();
		sign.dispose();
	});
	const compact = $derived(layout.kind !== 'desktop');
	let detent = $state<Detent | undefined>('full');

	// svelte-ignore state_referenced_locally
	const settings = new SettingsState({
		pwa: app.pwa,
		sync: () => app.sync,
		editor: () => app.editor,
	});
	const sign = new SignInState({
		client: () => import('../../lib/storage/github/github-shared').then((m) => m.githubClient()),
		// Signing in is the GitHub sheet's: this list only reads and signs out.
		signedIn: () => undefined,
	});
	const caps = capabilities();
	const apple = pageEnv().appleTouch;
	const sizes = editorSizes(matchMedia('(pointer: coarse)').matches);

	// Each time it opens: the numbers as the browser says them now, and the accounts as the device holds them.
	$effect(() => {
		if (!app.settingsOpen) return;
		untrack(() => {
			detent = 'full';
			void settings.load();
			void sign.load();
		});
	});

	const pwa = $derived(app.pwa);
	const offline = $derived(offlineState(pwa));
	const mode = $derived(installMode(pwa, apple));
	const persist = $derived(persistKey(settings.persisted));
	const usage = $derived(settings.usage);

	const updateText = $derived(
		updates === undefined
			? ''
			: updates.checking
				? strings.update.checking
				: updates.status === 'available'
					? strings.update.available
					: updates.status === 'current'
						? strings.update.current
						: '',
	);

	/** Reload: what autosave holds is stored first, then it asks only if changes would be lost (ADR-0012). */
	function reload(): void {
		void app.flush().then(() => updates?.reloadAsking(app.reloadQuestion));
	}

	const close = () => (app.settingsOpen = false);
	/** "Show all shortcuts": once this sheet is gone, so that the focus comes back from the list too. */
	let thenKeys = false;
</script>

{#snippet section(id: string, heading: string, body: Snippet)}
	<section aria-labelledby="{uid}-{id}" data-testid="settings-section-{id}">
		<h3 id="{uid}-{id}">{heading}</h3>
		{@render body()}
	</section>
{/snippet}

<Sheet
	open={app.settingsOpen}
	side="bottom"
	title={S.title}
	testid="settings-sheet"
	detent={compact ? detent : undefined}
	ondetent={(d) => (detent = d)}
	onclose={close}
	onleft={() => {
		restore?.();
		if (thenKeys) appKeys.listOpen = true;
		thenKeys = false;
	}}
>
	<div class="settings" data-testid="settings-body">
		{#if offline}
			{#snippet offlineBody()}
				<p class="status" data-testid="settings-offline" data-state={offline}>
					{S.offline[offline]}
				</p>
				<p class="hint">{S.offline.hint[offline]}</p>
			{/snippet}
			{@render section('offline', S.offline.heading, offlineBody)}
		{/if}

		{#snippet editorBody()}
			<div class="size">
				<label for="{uid}-size">{S.editor.size}</label>
				<select
					id="{uid}-size"
					data-testid="settings-editor-size"
					aria-describedby="{uid}-size-hint"
					value={settings.editorSize}
					onchange={(e) => settings.setEditorSize(e.currentTarget.value as EditorSize)}
				>
					{#each sizes as size (size)}<option value={size}>{S.editor.sizes[size]}</option>{/each}
				</select>
				<code aria-hidden="true">{S.editor.sample}</code>
			</div>
			<p class="hint" id="{uid}-size-hint">{S.editor.hint}</p>
		{/snippet}
		{@render section('editor', S.editor.heading, editorBody)}

		{#if layout.kind !== 'phone'}
			{#snippet keysBody()}
				<LetterKeys />
				<button
					type="button"
					data-testid="settings-shortcuts"
					onclick={() => {
						thenKeys = true;
						close();
					}}>{K.all}</button
				>
			{/snippet}
			{@render section('keys', K.title, keysBody)}
		{/if}

		{#snippet storageBody()}
			<dl>
				<dt>{S.storage.persistence}</dt>
				<dd data-testid="settings-persisted" data-state={persist}>
					{persist === 'yes'
						? S.storage.persistent
						: persist === 'no'
							? S.storage.notPersistent
							: S.storage.unknown}
				</dd>
				<dt>{S.storage.used}</dt>
				<dd
					data-testid="settings-usage"
					data-state={usage === undefined ? 'loading' : usage ? 'known' : 'unknown'}
				>
					{#if usage === undefined}
						…
					{:else if usage === null}
						{S.storage.usageUnknown}
					{:else}
						{S.storage.usage(formatBytes(usage.usage), formatBytes(usage.quota))}
					{/if}
				</dd>
			</dl>
			<p class="hint">
				{persist === 'yes'
					? S.storage.persistentHint
					: persist === 'no'
						? S.storage.notPersistentHint
						: S.storage.unknownHint}
			</p>
			<p class="hint">{S.storage.kept}</p>
			<!-- A new tab: the open plan and this sheet stay where they are. In an installed app the page is in
				the app's scope and opens in the app's own window (or its view), whose header links back to the app. -->
			<p class="hint">
				<a
					href={sitePath(S.storage.helpPath)}
					target="_blank"
					rel="noopener"
					data-testid="settings-help-link"
					>{S.storage.help}<span class="sr-only">. {S.storage.helpNewTab}</span></a
				>
			</p>
		{/snippet}
		{@render section('storage', S.storage.heading, storageBody)}

		{#if mode !== 'none' || settings.installNote !== ''}
			{#snippet installBody()}
				<SettingsInstall {mode} state={settings} />
			{/snippet}
			{@render section('install', S.install.heading, installBody)}
		{/if}

		{#if updates}
			{#snippet updatesBody()}
				<dl>
					<dt>{S.updates.version}</dt>
					<dd data-testid="settings-version">{buildLabel(updates.build)}</dd>
				</dl>
				<div class="actions">
					<button type="button" onclick={() => void updates.checkNow()} disabled={updates.checking}>
						{strings.update.check}
					</button>
					<button
						type="button"
						class:primary={updates.status === 'available'}
						data-testid="settings-reload"
						onclick={reload}>{strings.update.reload}</button
					>
				</div>
				<p class="hint" role="status" data-testid="settings-update-state">{updateText}</p>
				<p class="hint">{S.updates.note}</p>
			{/snippet}
			{@render section('updates', S.updates.heading, updatesBody)}
		{/if}

		{#if caps.folder}
			{#snippet folderBody()}
				<div class="check">
					<input
						id="{uid}-autosave"
						type="checkbox"
						data-testid="settings-autosave"
						checked={settings.autoSave}
						aria-describedby="{uid}-autosave-hint"
						onchange={(e) => settings.setAutoSave(e.currentTarget.checked)}
					/>
					<label for="{uid}-autosave">{S.folder.autoSave}</label>
					<p class="hint" id="{uid}-autosave-hint">{S.folder.autoSaveHint}</p>
				</div>
			{/snippet}
			{@render section('folder', S.folder.heading, folderBody)}
		{/if}

		{#snippet githubBody()}
			<SettingsAccounts {sign} />
		{/snippet}
		{@render section('github', S.github.heading, githubBody)}
	</div>
</Sheet>

<style>
	.settings {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		font-size: var(--text-sm);
	}
	section {
		display: grid;
		gap: var(--space-2);
		padding-block-end: var(--space-4);
		border-block-end: 1px solid var(--color-border);
	}
	section:last-of-type {
		padding-block-end: 0;
		border-block-end: 0;
	}
	h3 {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 700;
	}
	p {
		margin: 0;
		line-height: var(--leading);
	}
	.status {
		font-weight: 600;
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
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
	.size {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
	}
	.size label {
		font-weight: 600;
	}
	select {
		min-block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: max(16px, 1rem);
	}
	code {
		font-family: var(--font-mono);
		font-size: calc(max(16px, 1rem) * max(var(--editor-text-min, 0), var(--editor-text-scale, 1)));
	}
	.check {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: center;
		gap: var(--space-1) var(--space-3);
	}
	.check input {
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.check label {
		display: flex;
		align-items: center;
		min-block-size: var(--size-control);
		font-weight: 600;
	}
	.check .hint {
		grid-column: 2;
	}
	.hint a {
		display: inline-flex;
		align-items: center;
		min-block-size: var(--size-control);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		text-underline-offset: 0.2em;
	}
	a:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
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
	button:focus-visible,
	select:focus-visible,
	input:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button,
		select,
		.hint a {
			min-block-size: var(--size-tap);
		}
		.check input {
			inline-size: 1.75rem;
			block-size: 1.75rem;
		}
		.check label {
			min-block-size: var(--size-tap);
		}
	}
</style>
