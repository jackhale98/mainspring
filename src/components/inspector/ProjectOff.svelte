<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Why the project's settings cannot be changed here: no project header, or one written with a macro. -->
<script lang="ts">
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { projectSheetStrings as P } from '../../lib/strings-project-sheet';
	import { getInspector } from './context';
	import type { ProjectFrame } from './project-frame.svelte';

	let { frame }: { frame: ProjectFrame } = $props();
	const { showInText } = getInspector();
	const off = $derived(frame.off);
</script>

{#if frame.details === null}
	<p>{P.noHeader}</p>
{:else if off}
	<div>
		<p>{S.textOnly[off.reason]}</p>
		<button type="button" onclick={() => showInText(off.at)}>{S.showInText}</button>
	</div>
{/if}

<style>
	p {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	div {
		display: grid;
		gap: var(--space-1);
		margin-block-end: var(--space-3);
	}
	button {
		justify-self: start;
		min-block-size: 24px;
		padding: 0 2px;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-xs);
		text-decoration: underline;
		cursor: pointer;
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
</style>
