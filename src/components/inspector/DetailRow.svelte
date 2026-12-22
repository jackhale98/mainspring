<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One line of the short task details (phase-4.md 39, T34), in the sheet of a phone or a tablet: the
	setting's name and its value, which a tap opens to the editor right under it. A native <details>, so
	that it opens in a read-only tab too, where the fieldset around the details turns every button off.
	The editor mounts when it is opened, and it brings its own label, which only a screen reader needs
	here (Field.svelte, `data-row`).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '../Icon.svelte';

	interface Props {
		label: string;
		value: string;
		/** The value is only the default: nothing is written. */
		muted?: boolean;
		/** The row's name in the plan's terms, for the tests. */
		name: string;
		open: boolean;
		onopen: (open: boolean) => void;
		children: Snippet;
	}
	let { label, value, muted = false, name, open, onopen, children }: Props = $props();
</script>

<details class="line" data-detail={name} {open} ontoggle={(e) => onopen(e.currentTarget.open)}>
	<summary>
		<h3>{label}</h3>
		<span class="value" class:muted>{value}</span>
		<span class="chevron"><Icon name="chevronDown" size={16} /></span>
	</summary>
	{#if open}
		<div class="editor" data-row>{@render children()}</div>
	{/if}
</details>

<style>
	.line {
		border-block-end: 1px solid var(--color-border);
	}
	summary {
		display: grid;
		grid-template-columns: minmax(6rem, auto) minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--space-3);
		min-block-size: 3rem;
		padding-block: var(--space-2);
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	h3 {
		margin: 0;
		font-weight: 400;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	/* One line: the whole of a long value is in its editor. */
	.value {
		overflow: hidden;
		text-align: end;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.muted {
		color: var(--color-text-muted);
	}
	.chevron {
		display: grid;
		color: var(--color-text-muted);
	}
	.line[open] .chevron {
		rotate: 180deg;
	}
	.editor {
		padding-block: var(--space-1) var(--space-4);
	}
	summary:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
