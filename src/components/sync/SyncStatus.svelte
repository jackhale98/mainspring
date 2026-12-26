<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The sync status control in the top bar (phase-4.md 11.1, 12.3; T14): where the open plan lives
	and whether it is kept, as an icon and a short label, on every layout. The icon's shape and the
	label tell the states apart, not only the colour (WCAG 1.4.1). The label shows where the bar has
	room (a container query: 1100 px and up); under it, and on a phone, the
	control is the icon alone, with a dot for a state that wants attention, and the label is in its
	accessible name and in the panel.

	It shows `statusOf(app)` (lib/sync/shown.ts): a component of its own is the adapter's only
	reader, so T7's controller changes nothing here. Pressing it opens the Sync panel, a lazy chunk
	(SyncPanel.svelte: a popover beside the control, a bottom sheet on a tablet and a phone), loaded by the first
	press. Until it is loaded the button has no popover to toggle, so the first press asks for the
	chunk; once the panel is there, the declarative `popovertarget` toggles it (a script that also
	opened it would close it again in the same press).

	The live region says a change into a state that needs the person (queued, conflict, blocked,
	access, a failure), once per change and never for autosave (`viewOf`, lib/sync/status-view.ts).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { isSaveKey } from '../../lib/state/shortcuts';
	import { strings } from '../../lib/strings';
	import { statusOf } from '../../lib/sync/shown';
	import { viewOf } from '../../lib/sync/status-view';
	import Icon from '../Icon.svelte';
	import LazyMount from '../app/LazyMount.svelte';
	import Mark from '../app/Mark.svelte';

	interface Props {
		app: AppState;
		/** A tablet or a phone: the panel is a bottom sheet, which the press opens itself. */
		sheet?: boolean;
	}
	let { app, sheet = false }: Props = $props();

	const id = $props.id();
	const popoverId = `sync-panel-${id}`;
	const s = $derived(statusOf(app));
	const v = $derived(viewOf(s));
	const name = $derived(strings.sync.name(v.label));

	/** Shared with the panel: it opens on the first press and tells when it is mounted. */
	const panel = $state({ open: false, ready: false });
	let asked = $state(false);
	let button: HTMLButtonElement | undefined = $state();

	function press(): void {
		if (sheet || !panel.ready) {
			panel.open = true;
			asked = true;
		}
	}

	/**
	 * Ctrl or Cmd+S (phase-4.md 11.1): the browser's own Save is stopped at once; what the key does
	 * for this plan (a folder's Save, GitHub's Commit sheet, or the panel, which says where the
	 * plan is) is in a lazy module, fetched by the first press.
	 */
	function onkeydown(e: KeyboardEvent): void {
		if (!isSaveKey(e) || e.defaultPrevented) return;
		e.preventDefault();
		// A Task details field still being edited applies its change on blur: let it, so that what is
		// saved or listed in the Commit sheet includes it (T14 part two review B1).
		// Not a field inside a modal sheet (the commit message, a dialog's own field): the key does not
		// save from there, and the focus would fall to the page (re-check L1). The task details are a
		// sheet that is not modal, so their fields still apply on blur.
		const field = document.activeElement;
		if (
			field instanceof HTMLElement &&
			field.matches('input, textarea, select') &&
			!field.closest('dialog[data-modal="true"]')
		)
			field.blur();
		void import('../../lib/sync/save-key').then((m) =>
			m.saveKey(app, {
				openPanel() {
					if (!panel.open) press();
					if (!sheet && panel.ready) panel.open = true;
				},
			}),
		);
	}

	/** What a screen reader hears; the key of the state before this one decides, not the counts. */
	let said = $state('');
	let before = untrack(() => v.key);
	$effect(() => {
		const now = v;
		if (now.key === before) return;
		before = now.key;
		said = now.say ? strings.sync.name(now.label) : '';
	});
</script>

<svelte:window {onkeydown} />
<button
	bind:this={button}
	type="button"
	class="sync"
	data-testid="sync-status"
	data-kind={s.kind}
	data-tone={v.tone}
	aria-label={name}
	aria-haspopup={sheet ? 'dialog' : undefined}
	aria-expanded={panel.open}
	popovertarget={sheet ? undefined : popoverId}
	title={name}
	onclick={press}
>
	{#if v.icon === 'busy'}<Mark size={16} busy />{:else}<Icon name={v.icon} size={17} />{/if}
	<span class="label">{v.label}</span>
	<span class="pip" aria-hidden="true"></span>
</button>
<div class="sr-only" role="status" aria-live="polite" data-testid="sync-live">{said}</div>
<LazyMount
	when={asked}
	load={() => import('./SyncPanel.svelte')}
	props={{ app, sheet, id: popoverId, panel }}
	onfail={() => app.edits?.say(strings.keep.loadFailed, true)}
/>
<!-- The Commit sheet (T14 part two): opened by the panel's Commit, by Ctrl or Cmd+S on a GitHub plan, and by the conflict view's Commit merge. -->
<LazyMount
	when={app.commitOpen === true}
	load={() => import('./CommitSheet.svelte')}
	props={{
		app,
		restore: () => button && document.activeElement === document.body && button.focus(),
	}}
	onfail={() => {
		app.commitOpen = false;
		app.edits?.say(strings.keep.loadFailed);
	}}
/>

<!-- The conflict view (T16): opened by the panel's Resolve conflicts… and by the Commit sheet's conflict answer. -->
<LazyMount
	when={app.conflictOpen === true}
	load={() => import('./ConflictView.svelte')}
	props={{
		app,
		restore: () => button && document.activeElement === document.body && button.focus(),
	}}
	onfail={() => {
		app.conflictOpen = false;
		app.edits?.say(strings.keep.loadFailed);
	}}
/>

<style>
	.sync {
		position: relative;
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		gap: 8px;
		inline-size: var(--size-control);
		min-inline-size: var(--size-control);
		block-size: var(--size-control);
		padding: 0;
		border: 1px solid var(--color-border-strong);
		/* A rounded square like its neighbours; the pill form (with a label) matches the plan chip. */
		border-radius: var(--radius-md);
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	.sync:hover {
		background: var(--color-row-hover);
	}
	.sync:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.sync :global(.icon),
	.sync :global(.mark) {
		color: var(--color-text-muted);
	}
	.sync[data-tone='ok'] :global(.icon) {
		color: var(--color-status-ok);
	}
	.sync[data-tone='attention'] :global(.icon) {
		color: var(--color-brass-ink);
	}
	.sync[data-tone='error'] :global(.icon) {
		color: var(--color-ruby);
	}
	/* A state that wants attention, where there is no label to say it. */
	.pip {
		position: absolute;
		inset-block-start: 3px;
		inset-inline-end: 3px;
		display: none;
		inline-size: 9px;
		block-size: 9px;
		border: 2px solid var(--color-surface);
		border-radius: 50%;
		box-sizing: content-box;
		background: var(--color-brass-deep);
	}
	.sync[data-tone='attention'] .pip,
	.sync[data-tone='error'] .pip {
		display: block;
	}
	.sync[data-tone='error'] .pip {
		background: var(--color-ruby);
	}
	/* The label shows where the bar has room. */
	.label {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	/* A desktop and a tablet: words on the bar, not a box (ADR-0025). */
	@container topbar (min-width: 520px) {
		.sync {
			border-color: transparent;
			background: transparent;
			box-shadow: none;
		}
	}
	@container topbar (min-width: 1100px) {
		.sync {
			inline-size: auto;
			justify-content: flex-start;
			padding-inline: 10px;
			color: var(--color-text-muted);
		}
		.label {
			position: static;
			inline-size: auto;
			block-size: auto;
			min-inline-size: 0;
			overflow: hidden;
			clip-path: none;
			text-overflow: ellipsis;
		}
		.pip {
			display: none !important;
		}
	}
	@media (pointer: coarse) {
		.sync {
			min-block-size: var(--size-tap);
		}
	}
</style>
