<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One line of the short task details (phase-4.md 39, T34), in the sheet of a phone or a tablet: the
	setting's name and its value, which a tap opens to the editor right under it. A native <details>, so
	that it opens in a read-only tab too, where the fieldset around the details turns every button off.
	The editor mounts when it is opened, and it brings its own label, which only a screen reader needs
	here (Field.svelte, `data-row`). A row of Settings (`setting`) stands under a heading of its own part,
	with the name first and the value quiet; one with several settings in it (`fields`) has their names
	beside them (`data-beside`).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { disclosure } from '../../lib/ui/disclosure.svelte';
	import Icon from '../Icon.svelte';

	interface Props {
		label: string;
		value: string;
		/** Before the value's words, given the row's name. */
		lead?: Snippet<[string]> | undefined;
		/** The value is only the default: nothing is written. */
		muted?: boolean;
		/** The row's name in the plan's terms, for the tests. */
		name: string;
		open: boolean;
		onopen: (open: boolean) => void;
		setting?: boolean;
		fields?: boolean;
		children: Snippet;
	}
	let {
		label,
		value,
		lead,
		muted = false,
		name,
		open,
		onopen,
		setting = false,
		fields = false,
		children,
	}: Props = $props();
</script>

<details
	class="line"
	class:setting
	data-detail={name}
	{@attach disclosure(
		() => open,
		(on) => onopen(on),
	)}
>
	<summary>
		<svelte:element this={setting ? 'h4' : 'h3'} class="name">{label}</svelte:element>
		<span class="value" class:muted={muted || setting} title={setting ? value : undefined}
			>{@render lead?.(name)}{value}</span
		>
		<span class="chevron"><Icon name="chevronDown" size={16} /></span>
	</summary>
	{#if open}
		<div class="editor" data-row={fields ? undefined : ''} data-beside={fields ? '' : undefined}>
			{@render children()}
		</div>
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
		/* The outline of the focus has room around the text. */
		margin-inline: calc(-1 * var(--space-2));
		padding-inline: var(--space-2);
		padding-block: var(--space-2);
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	.name {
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
	.setting summary {
		min-block-size: 2.625rem;
	}
	.setting .name {
		color: var(--color-text);
	}
	.setting .value {
		font-size: var(--text-sm);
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
	@media (pointer: coarse) {
		.setting summary {
			min-block-size: 3rem;
		}
	}
	summary:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
		border-radius: var(--radius-sm);
	}
</style>
