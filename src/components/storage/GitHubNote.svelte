<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One state of a GitHub list, said in a line and, where it helps, a button (phase-4.md 11.1; T15):
	loading (a status that is read out politely), empty, and a failure (an alert). The sheet's lists
	(repositories, branches, folders) all use it, so each state looks and reads the same. The failure's
	text is the words of strings-github.ts for its kind (offline, rate-limited, no access, too large);
	nothing here shows a detail, a URL or a token.
-->
<script lang="ts">
	import { githubStrings as G } from '../../lib/strings-github';
	import Icon from '../Icon.svelte';

	interface Props {
		kind: 'loading' | 'empty' | 'error';
		text: string;
		/** A button: Try again for a failure, Refresh for an empty list. */
		retry?: (() => void) | undefined;
		retryLabel?: string;
		testid?: string;
	}
	let { kind, text, retry, retryLabel = G.buttons.retry, testid }: Props = $props();
</script>

<div
	class="note"
	class:error={kind === 'error'}
	role={kind === 'error' ? 'alert' : 'status'}
	data-state={kind}
	data-testid={testid}
>
	{#if kind === 'loading'}<span class="spin" aria-hidden="true"></span>
	{:else if kind === 'error'}<Icon name="alert" size={16} />{/if}
	<p>{text}</p>
	{#if retry}<button type="button" onclick={retry}>{retryLabel}</button>{/if}
</div>

<style>
	.note {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		color: var(--color-text);
	}
	.note.error {
		border-color: var(--color-ruby);
		background: var(--color-ruby-wash);
		color: var(--color-ruby-ink);
	}
	p {
		flex: 1 1 14rem;
		margin: 0;
		line-height: var(--leading);
		overflow-wrap: anywhere;
	}
	/* A small turning ring; still, with reduced motion. */
	.spin {
		flex: none;
		inline-size: 1rem;
		block-size: 1rem;
		border: 2px solid var(--color-border-strong);
		border-block-start-color: var(--color-accent);
		border-radius: 50%;
		animation: turn 0.9s linear infinite;
	}
	@keyframes turn {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spin {
			animation: none;
		}
	}
</style>
