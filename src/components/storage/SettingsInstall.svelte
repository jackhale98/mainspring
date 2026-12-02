<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Install section of Settings (phase-4.md 9.2, 18.21; T17), by `installMode`: "Install app" where
	Chromium kept its prompt, the Add to Home Screen steps on an iPhone or iPad, and what came of a
	press that the browser dismissed (the prompt is spent by one press). The button calls the
	browser's prompt from its own click (`SettingsState.install`: nothing is awaited before it).
-->
<script lang="ts">
	import type { InstallMode } from '../../lib/app/settings-view';
	import type { SettingsState } from '../../lib/state/settings.svelte';
	import { settingsStrings as S } from '../../lib/strings-settings';

	interface Props {
		mode: InstallMode;
		state: SettingsState;
	}
	let { mode, state: settings }: Props = $props();
	const I = S.install;
</script>

{#if mode === 'button'}
	<p class="hint">{I.buttonHint}</p>
	<div class="actions">
		<button
			type="button"
			class="primary"
			data-testid="settings-install"
			aria-disabled={settings.installing ? 'true' : undefined}
			onclick={() => void settings.install()}>{I.button}</button
		>
	</div>
{:else if mode === 'ios'}
	<div class="ios" data-testid="settings-ios-steps">
		<p class="title">{I.iosTitle}</p>
		<ol>
			{#each I.iosSteps as step (step)}<li>{step}</li>{/each}
		</ol>
		<p class="hint">{I.iosNote}</p>
	</div>
{/if}
{#if settings.installNote}
	<p class="hint" role="status" data-testid="settings-install-note">{I[settings.installNote]}</p>
{/if}

<style>
	p {
		margin: 0;
		line-height: var(--leading);
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.title {
		font-weight: 600;
	}
	.ios {
		display: grid;
		gap: var(--space-2);
	}
	ol {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding-inline-start: 1.4em;
		line-height: var(--leading);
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
	button.primary:hover:not([aria-disabled='true']) {
		background: var(--color-accent-hover);
	}
	button[aria-disabled='true'] {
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
