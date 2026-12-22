<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Sync panel's two lists for a plan on GitHub (phase-4.md 44, T42), in place of the panel's own content
	while one is open: its branches (Branches.svelte) or its past versions (Versions.svelte). A lazy
	chunk; the look they share is here.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import type { GitHubLocation } from '../../lib/storage/types';
	import Branches from './Branches.svelte';
	import Versions from './Versions.svelte';

	interface Props {
		app: AppState;
		view: 'branches' | 'versions';
		location: GitHubLocation;
		close?: (() => void) | undefined;
	}
	let { app, view, location, close }: Props = $props();
</script>

<div class="plan-lists">
	{#if view === 'branches'}
		<Branches {app} {location} {close} />
	{:else}
		<Versions {app} {close} />
	{/if}
</div>

<style>
	.plan-lists :global {
		.list-view {
			display: flex;
			flex-direction: column;
			gap: var(--space-3);
			font-size: var(--text-sm);
		}
		.hint,
		.problem {
			margin: 0;
			color: var(--color-text-muted);
			font-size: var(--text-xs);
			line-height: var(--leading);
		}
		.problem {
			color: var(--color-ruby-ink);
		}
		.problem:empty {
			display: none;
		}
		ul {
			display: grid;
			gap: var(--space-1);
			margin: 0;
			padding: 0;
			list-style: none;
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
		button.wide {
			align-self: flex-start;
		}
		button.row {
			display: flex;
			align-items: center;
			gap: var(--space-2);
			inline-size: 100%;
			padding: var(--space-2) var(--space-3);
			border-color: transparent;
			border-radius: var(--radius-md);
			background: transparent;
			font-weight: 400;
			text-align: start;
		}
		button.row:hover {
			background: var(--color-row-hover);
		}
		button.row[aria-current='true'] {
			background: var(--color-row-selected);
			font-weight: 600;
		}
		button[aria-disabled='true'] {
			cursor: progress;
		}
		button:focus-visible,
		a:focus-visible {
			outline: 3px solid var(--color-focus);
			outline-offset: 1px;
		}
		.name {
			flex: 1;
			min-inline-size: 0;
			overflow-wrap: anywhere;
		}
		.sub {
			display: block;
			color: var(--color-text-muted);
			font-size: var(--text-xs);
			font-weight: 400;
		}
		.tag {
			flex: none;
			color: var(--color-text-muted);
			font-size: var(--text-xs);
			font-weight: 600;
		}
		.tag.on {
			color: var(--color-accent);
		}
		.buttons {
			display: flex;
			flex-wrap: wrap;
			gap: var(--space-2);
		}
		a {
			color: var(--color-accent);
		}
		@media (pointer: coarse) {
			button {
				min-block-size: var(--size-tap);
			}
		}
	}
</style>
