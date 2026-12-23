<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What is under one heading of the settings that belong to this browser (phase-4.md 9.1, 9.2, 9.4,
	11.1, 18.6, 18.21, 28, 29; T17). The rows of Settings (inspector/SettingsPanel.svelte) and the
	sections of a phone's sheet (SettingsSheet.svelte) both draw it; what it holds and does is
	browser-settings.svelte.ts and lib/state/settings.svelte.ts.
-->
<script lang="ts">
	import { formatBytes } from '../../lib/app/settings-view';
	import { buildLabel } from '../../lib/app/build';
	import type { EditorSize } from '../../lib/state/editor-size';
	import { sitePath } from '../../lib/site-path';
	import { strings } from '../../lib/strings';
	import { settingsStrings as S } from '../../lib/strings-settings';
	import type { BrowserPartId, BrowserSettings } from './browser-settings.svelte';
	import SettingsAccounts from './SettingsAccounts.svelte';
	import SettingsInstall from './SettingsInstall.svelte';

	let { part, browser }: { part: BrowserPartId; browser: BrowserSettings } = $props();
	const uid = $props.id();
	// svelte-ignore state_referenced_locally
	const { state, updates, sizes } = browser;
</script>

<div class="part">
	{#if part === 'offline' && browser.offline}
		<p class="status" data-testid="settings-offline" data-state={browser.offline}>
			{S.offline[browser.offline]}
		</p>
		<p class="hint">{S.offline.hint[browser.offline]}</p>
	{:else if part === 'editor'}
		<div class="size">
			<label for="{uid}-size">{S.editor.size}</label>
			<select
				id="{uid}-size"
				data-testid="settings-editor-size"
				aria-describedby="{uid}-size-hint"
				value={state.editorSize}
				onchange={(e) => state.setEditorSize(e.currentTarget.value as EditorSize)}
			>
				{#each sizes as size (size)}<option value={size}>{S.editor.sizes[size]}</option>{/each}
			</select>
			<code aria-hidden="true">{S.editor.sample}</code>
		</div>
		<p class="hint" id="{uid}-size-hint">{S.editor.hint}</p>
	{:else if part === 'storage'}
		<dl>
			<dt>{S.storage.persistence}</dt>
			<dd data-testid="settings-persisted" data-state={browser.persist}>
				{browser.persist === 'yes'
					? S.storage.persistent
					: browser.persist === 'no'
						? S.storage.notPersistent
						: S.storage.unknown}
			</dd>
			<dt>{S.storage.used}</dt>
			<dd
				data-testid="settings-usage"
				data-state={state.usage === undefined ? 'loading' : state.usage ? 'known' : 'unknown'}
			>
				{#if state.usage === undefined}
					…
				{:else if state.usage === null}
					{S.storage.usageUnknown}
				{:else}
					{S.storage.usage(formatBytes(state.usage.usage), formatBytes(state.usage.quota))}
				{/if}
			</dd>
		</dl>
		<p class="hint">
			{browser.persist === 'yes'
				? S.storage.persistentHint
				: browser.persist === 'no'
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
	{:else if part === 'install'}
		<SettingsInstall mode={browser.mode} {state} />
	{:else if part === 'updates' && updates}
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
				onclick={() => browser.reload()}>{strings.update.reload}</button
			>
		</div>
		<p class="hint" role="status" data-testid="settings-update-state">{browser.updateText}</p>
		<p class="hint">{S.updates.note}</p>
	{:else if part === 'folder'}
		<div class="check">
			<input
				id="{uid}-autosave"
				type="checkbox"
				data-testid="settings-autosave"
				checked={state.autoSave}
				aria-describedby="{uid}-autosave-hint"
				onchange={(e) => state.setAutoSave(e.currentTarget.checked)}
			/>
			<label for="{uid}-autosave">{S.folder.autoSave}</label>
			<p class="hint" id="{uid}-autosave-hint">{S.folder.autoSaveHint}</p>
		</div>
	{:else if part === 'github'}
		<SettingsAccounts sign={browser.sign} />
	{/if}
</div>

<style>
	.part {
		display: grid;
		gap: var(--space-2);
		font-size: var(--text-sm);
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
	/* In a row of Settings the row shows the name (DetailRow.svelte). */
	:global([data-row]) .size label {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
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
