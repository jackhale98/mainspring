<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Switches the open file: tabs on tablets and desktops (a tablist with arrow keys), a select on
	phones, where tabs would not fit and a tab bar already sits at the bottom (phase-1.md 8.1).

	"New file…" (phase-4.md 21; T27b): a "+" after the tabs, and a button beside the select on a
	phone. It opens the dialog (NewFileDialog.svelte, a lazy chunk, as the plan chooser is): a
	popover beside the "+" on a desktop, a bottom sheet on a tablet and a phone. Until the chunk is
	loaded the button has no popover to toggle, so the first press asks for it; once it is there the
	declarative `popovertarget` toggles it. A read-only tab has no "+".

	A file no include reaches (`app.unlinked`; Undo of a new file took out its include line) says
	"Not included" in text on its tab or option, with the explanation as its tooltip and description.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { AppState } from '../lib/state/app.svelte';
	import type { LayoutKind } from '../lib/state/layout.svelte';
	import { strings } from '../lib/strings';
	import Icon from './Icon.svelte';
	import LazyMount from './app/LazyMount.svelte';
	import Select from './ui/Select.svelte';

	interface Props {
		app: AppState;
		layout: LayoutKind;
	}
	let { app, layout }: Props = $props();

	const E = strings.editor;
	const uid = $props.id();
	const popoverId = `new-file-${uid}`;
	const hintId = `file-hint-${uid}`;
	let list: HTMLDivElement | undefined = $state();

	/** The dialog is a bottom sheet (a tablet or a phone), not a popover. */
	const sheet = $derived(layout !== 'desktop');
	/** Shared with the dialog: it opens on the first press and tells when it is mounted. */
	const panel = $state({ open: false, ready: false });
	let asked = $state(false);

	function press(): void {
		if (sheet || !panel.ready) {
			panel.open = true;
			asked = true;
		}
	}

	async function onkeydown(event: KeyboardEvent): Promise<void> {
		const files = app.files;
		const at = files.indexOf(app.activeFile);
		let next = at;
		if (event.key === 'ArrowRight') next = (at + 1) % files.length;
		else if (event.key === 'ArrowLeft') next = (at - 1 + files.length) % files.length;
		else if (event.key === 'Home') next = 0;
		else if (event.key === 'End') next = files.length - 1;
		else return;
		event.preventDefault();
		const path = files[next];
		if (path === undefined) return;
		app.openFile(path);
		await tick();
		list?.querySelector<HTMLElement>(`#file-tab-${next}`)?.focus();
	}
</script>

{#snippet add(phone: boolean)}
	<button
		type="button"
		class="add"
		class:phone
		data-testid="new-file-button"
		aria-label={E.newFile}
		title={E.newFile}
		aria-haspopup="dialog"
		aria-expanded={panel.open}
		popovertarget={sheet ? undefined : popoverId}
		onclick={press}
	>
		<Icon name="plus" size={16} stroke={2.2} />
	</button>
	<LazyMount
		when={asked}
		load={() => import('./NewFileDialog.svelte')}
		props={{ app, sheet, id: popoverId, panel }}
		onfail={() => app.edits?.say(strings.keep.loadFailed, true)}
	/>
{/snippet}

{#if app.unlinked.size > 0}
	<span id={hintId} class="sr-only">{E.notIncludedHint}</span>
{/if}
{#if layout === 'phone'}
	<div class="phone">
		<label class="select">
			<span class="sr-only">{E.file}</span>
			<Select
				value={app.activeFile}
				onchange={(v) => app.openFile(v)}
				disabled={app.files.length < 2}
				title={app.unlinked.has(app.activeFile) ? E.notIncludedHint : undefined}
				aria-describedby={app.unlinked.has(app.activeFile) ? hintId : undefined}
				options={app.files.map((path) => ({
					value: path,
					// The open file has the pill beside the select, so its own label stays short (and whole).
					label:
						app.unlinked.has(path) && path !== app.activeFile ? `${path} (${E.notIncluded})` : path,
				}))}
			/>
		</label>
		{#if !app.readOnly}{@render add(true)}{/if}
		<!-- The select's own text may be clipped on a narrow phone: the mark is said beside it too. -->
		{#if app.unlinked.has(app.activeFile)}
			<span class="flag" title={E.notIncludedHint}>{E.notIncluded}</span>
		{/if}
	</div>
{:else}
	<div class="switcher">
		<!-- svelte-ignore a11y_interactive_supports_focus -->
		<div class="tabs" role="tablist" aria-label={E.files} bind:this={list} {onkeydown}>
			{#each app.files as path, i (path)}
				{@const unlinked = app.unlinked.has(path)}
				<button
					type="button"
					role="tab"
					id="file-tab-{i}"
					aria-selected={path === app.activeFile}
					aria-controls="panel-editor"
					aria-describedby={unlinked ? hintId : undefined}
					tabindex={path === app.activeFile ? 0 : -1}
					title={unlinked ? `${path}: ${E.notIncludedHint}` : path}
					onclick={() => app.openFile(path)}
				>
					{path}
					{#if unlinked}<span class="flag">{E.notIncluded}</span>{/if}
				</button>
			{/each}
		</div>
		{#if !app.readOnly}{@render add(false)}{/if}
	</div>
{/if}

<style>
	.switcher {
		display: flex;
		align-items: center;
		min-inline-size: 0;
	}
	.tabs {
		display: flex;
		min-inline-size: 0;
		overflow-x: auto;
	}
	[role='tab'] {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2.5rem;
		padding-inline: var(--space-4);
		border: 0;
		border-block-end: 3px solid transparent;
		background: transparent;
		color: var(--color-text-muted);
		font: inherit;
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		white-space: nowrap;
		cursor: pointer;
	}
	[role='tab'][aria-selected='true'] {
		border-block-end-color: var(--color-accent);
		color: var(--color-text);
		font-weight: 600;
	}
	[role='tab']:hover {
		background: var(--color-row-hover);
	}
	/* Text, not colour alone: the words are the mark, the outline is only a help to the eye. */
	.flag {
		padding: 0 var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		font-family: var(--font-body, inherit);
		font-size: var(--text-xs);
		font-weight: 500;
	}
	.add {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		min-inline-size: 2.5rem;
		min-block-size: 2.5rem;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.add:hover {
		background: var(--color-row-hover);
		color: var(--color-text);
	}
	.add:focus-visible,
	[role='tab']:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
	}
	/* One row with the editor's Format and Docs (EditorPanel.svelte): a long file name shrinks the
	   select (its text is cut), never pushes the buttons off the row. */
	.phone {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	.phone .select {
		min-inline-size: 0;
	}
	.phone .select :global(select) {
		max-inline-size: 100%;
		text-overflow: ellipsis;
	}
	.add.phone {
		min-inline-size: var(--size-tap);
		min-block-size: var(--size-tap);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
	}
	@media (pointer: coarse) {
		.add {
			min-inline-size: var(--size-tap);
			min-block-size: var(--size-tap);
		}
	}
	.select :global(select) {
		min-block-size: var(--size-tap);
		max-inline-size: 60vw;
		border-color: var(--color-border);
		border-radius: var(--radius-sm);
		font-family: var(--font-mono);
	}
</style>
