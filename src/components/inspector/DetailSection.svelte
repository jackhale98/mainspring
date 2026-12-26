<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One named section of the details in the side panel (ADR-0025 #4): it opens in place, and closed it
	says which of its settings the plan sets. Whether it is open is remembered for every task and person
	(lib/inspector/sections.ts). A native <details>, so it opens in a read-only tab too, where the
	fieldset around the details turns every button off.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Section } from '../../lib/inspector/sections';
	import { detailSections } from '../../lib/inspector/sections.svelte';
	import { disclosure } from '../../lib/ui/disclosure.svelte';
	import Icon from '../Icon.svelte';

	interface Props {
		name: Section;
		label: string;
		/** A few words about what is in it, shown while it is closed. */
		value?: string;
		children: Snippet;
	}
	let { name, label, value = '', children }: Props = $props();
	const open = $derived(detailSections.isOpen(name));
</script>

<details
	class="section"
	data-section={name}
	{@attach disclosure(
		() => open,
		(on) => detailSections.set(name, on),
	)}
>
	<summary>
		<h3>{label}</h3>
		{#if !open && value !== ''}<span class="value" title={value}>{value}</span>{/if}
		<span class="chevron"><Icon name="chevronDown" size={16} /></span>
	</summary>
	{#if open}<div class="content">{@render children()}</div>{/if}
</details>

<style>
	.section {
		border-block-start: 1px solid var(--color-border);
	}
	summary {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: 2.75rem;
		/* The outline of the focus has room around the text. */
		margin-inline: calc(-1 * var(--space-2));
		padding-inline: var(--space-2);
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	h3 {
		flex: none;
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.value {
		overflow: hidden;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chevron {
		display: grid;
		margin-inline-start: auto;
		color: var(--color-text-muted);
	}
	.section[open] .chevron {
		rotate: 180deg;
	}
	summary:hover .chevron {
		color: var(--color-text);
	}
	.content {
		display: grid;
		gap: var(--space-3);
		padding-block-end: var(--space-4);
	}
	summary:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
		border-radius: var(--radius-sm);
	}
</style>
