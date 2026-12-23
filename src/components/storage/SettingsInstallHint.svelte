<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The one install hint (phase-4.md 9.2, 18.21; T17), under the top bar where the plan notice is: after
	a plan has been kept here on an earlier visit (`AppPwa.returning`: nothing is suggested on a first
	visit), once the browser can install the app or the device is an iPhone or iPad that can add it to
	the Home Screen (`hintDue`, lib/app/settings-view.ts). Where neither is true it shows nothing.
	- Chromium: "Install app", which calls the browser's prompt from its own click, and "Not now".
	- iOS: a sentence and "Show the steps", which opens Settings, and "Not now".
	Any of the three ends it for good on this device (a preference); so does installing, in Settings
	or from the browser. A lazy chunk: App.svelte mounts it for a returning visit with a kept plan.
-->
<script lang="ts">
	import { hintDismissed, hintDue, dismissHint } from '../../lib/app/settings-view';
	import type { AppState } from '../../lib/state/app.svelte';
	import { pageEnv } from '../../lib/state/plan-chooser';
	import { installHintStrings as H } from '../../lib/strings-install-hint';

	interface Props {
		app: AppState;
	}
	let { app }: Props = $props();

	const apple = pageEnv().appleTouch;
	let ended = $state(false);
	/**
	 * Read again whenever the browser offers the install again, so an end recorded in Settings
	 * meanwhile holds (T17 review).
	 */
	const done = $derived.by(() => {
		void app.pwa.installable;
		return ended || hintDismissed(app.pwa.prefs);
	});
	let box: HTMLDivElement | undefined = $state();
	const mode = $derived(
		hintDue(
			{
				installed: app.pwa.installed,
				installable: app.pwa.installable,
				returning: app.pwa.returning,
				kept: app.keeping.keep.kind === 'stored',
				dismissed: done,
			},
			apple,
		),
	);

	/** Ends the hint for good; focus that was on it goes to the page, not to nothing. */
	function end(): void {
		const had = box?.contains(document.activeElement) === true;
		dismissHint(app.pwa.prefs);
		ended = true;
		if (had) document.getElementById('main')?.focus();
	}

	/** Straight from the click: the browser's prompt needs the tap (`AppPwa.install`). */
	function install(): void {
		void app.pwa.install().catch(() => undefined);
		end();
	}

	function steps(): void {
		app.openSettings('set-install');
		end();
	}
</script>

{#if mode !== 'none'}
	<div
		class="hint"
		role="region"
		aria-label={H.label}
		data-testid="install-hint"
		data-mode={mode}
		bind:this={box}
	>
		<p>{mode === 'button' ? H.text.button : H.text.ios}</p>
		{#if mode === 'button'}
			<button type="button" class="primary" data-testid="install-hint-install" onclick={install}
				>{H.button}</button
			>
		{:else}
			<button type="button" class="primary" data-testid="install-hint-steps" onclick={steps}
				>{H.steps}</button
			>
		{/if}
		<button type="button" data-testid="install-hint-dismiss" onclick={end}>{H.dismiss}</button>
	</div>
{/if}

<style>
	.hint {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-4);
		margin-block-end: var(--gap-panel);
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
		border-radius: 14px;
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
		color: var(--color-text);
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
	button.primary:hover {
		background: var(--color-accent-hover);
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
