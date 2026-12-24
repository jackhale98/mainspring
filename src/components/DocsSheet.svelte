<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The documentation for the keyword or id at the editor's cursor, in a bottom sheet. Hover does
	not exist on touch, so every width has the Docs button; this is what it opens. The content is
	the same `docsAtCursor` the keyboard command shows as a tooltip, in the hover's order: the syntax
	line, the documentation (or the summary), then the notes, the loading note last (ADR-0017).
	On an id declared elsewhere, "Go to definition" (T30): F12 and the Ctrl or Cmd click for a finger.
-->
<script lang="ts">
	import type { AppState } from '../lib/state/app.svelte';
	import { strings } from '../lib/strings';
	import { editorStrings } from '../lib/strings-editor';
	import Sheet from './Sheet.svelte';

	let { app }: { app: AppState } = $props();
	const doc = $derived(app.docsContent);
</script>

<Sheet
	open={app.docsOpen}
	side="bottom"
	title={strings.editor.docsTitle}
	onclose={() => (app.docsOpen = false)}
>
	{#if doc}
		<h3 class="heading">{doc.title}</h3>
		{#if doc.code}<pre class="code"><code>{doc.code}</code></pre>{/if}
		{#if doc.body}<p class="body">{doc.body}</p>{/if}
		{#each doc.notes as note (note)}<p class="note">{note}</p>{/each}
		{#if doc.seeAlso.length > 0}
			<p class="see">
				{editorStrings.hover.seeAlso(doc.seeAlso)}
			</p>
		{/if}
		{#if app.docsTarget}
			<button
				type="button"
				data-testid="docs-go-to-definition"
				onclick={() => {
					app.docsOpen = false;
					app.goTo(app.docsTarget);
				}}>{editorStrings.commands.goToDefinition.label}</button
			>
		{/if}
	{/if}
</Sheet>

<style>
	.heading {
		margin: 0 0 var(--space-2);
		font-size: var(--text-md);
	}
	.code {
		margin: 0 0 var(--space-3);
		padding: var(--space-2) var(--space-3);
		overflow-x: auto;
		border-radius: var(--radius-sm);
		background: var(--color-surface-sunken);
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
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
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
	.body,
	.note,
	.see {
		margin: 0 0 var(--space-3);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.note,
	.see {
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
</style>
