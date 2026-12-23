<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A phone's Settings (phase-4.md 9.1, 9.2, 9.4, 11.1; T17): the shared modal sheet at full height, open
	while `app.settingsOpen` is set (`app.openSettings()`: the Sync panel's Settings… and the app's
	details). A lazy chunk. Its sections, each with its own heading, are browser-settings.svelte.ts's
	parts; a desktop and a tablet have the same parts in Settings (inspector/SettingsPanel.svelte).
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { Detent } from '../../lib/inspector/detent';
	import type { AppState } from '../../lib/state/app.svelte';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
	import { settingsStrings as S } from '../../lib/strings-settings';
	import Sheet from '../Sheet.svelte';
	import { BrowserSettings } from './browser-settings.svelte';
	import BrowserPart from './BrowserPart.svelte';

	interface Props {
		app: AppState;
		/** This app's build and whether a newer one is deployed (ADR-0012). */
		updates?: AppUpdates | undefined;
		/** Gives the focus back to the control that opened the sheet when it has closed over nothing that has it. */
		restore?: (() => void) | undefined;
	}
	let { app, updates, restore }: Props = $props();

	const uid = $props.id();
	// svelte-ignore state_referenced_locally
	const browser = new BrowserSettings(app, updates);
	onMount(() => () => browser.dispose());
	let detent = $state<Detent | undefined>('full');

	// Each time it opens: at full height, with everything read again.
	$effect(() => {
		if (!app.settingsOpen) return;
		untrack(() => {
			detent = 'full';
			browser.load();
		});
	});
</script>

<Sheet
	open={app.settingsOpen}
	side="bottom"
	title={S.title}
	testid="settings-sheet"
	{detent}
	ondetent={(d) => (detent = d)}
	onclose={() => (app.settingsOpen = false)}
	onleft={() => restore?.()}
>
	<div class="settings" data-testid="settings-body">
		{#each browser.parts as part (part)}
			<section aria-labelledby="{uid}-{part}" data-testid="settings-section-{part}">
				<h3 id="{uid}-{part}">{S[part].heading}</h3>
				<BrowserPart {part} {browser} />
			</section>
		{/each}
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
</style>
