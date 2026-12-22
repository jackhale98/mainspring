<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- What Issues says in place of the list, and what can be done about it (phase-5.md, release 2, criterion 4). -->
<script lang="ts">
	import { issueStrings as S } from '../../lib/strings-issues';
	import type { IssuesState } from './issues-state.svelte';
	import type { Instead } from './types';

	interface Props {
		s: IssuesState;
		kind: Instead;
		/** Signed in with a pasted token, whose permission is changed somewhere else than the app's. */
		token: boolean;
		reconnect: () => void;
	}
	let { s, kind, token, reconnect }: Props = $props();
	const text = $derived.by((): string => {
		if (kind === 'permission') return token ? S.permission.token : S.permission.app;
		if (kind === 'off') return S.off;
		if (kind === 'offline') return S.offline(null);
		return s.problem ? S.why(s.problem) : S.loading;
	});
</script>

<div class="message" role="status">
	<p>{text}</p>
	{#if kind === 'permission'}
		<p class="small">{S.permission.safe}</p>
		<a
			href={token
				? 'https://github.com/settings/personal-access-tokens'
				: 'https://github.com/settings/installations'}
			target="_blank"
			rel="noopener noreferrer">{S.permission.open}</a
		>
	{/if}
	{#if kind === 'problem' && s.problem?.kind === 'auth'}
		<button type="button" onclick={reconnect}>{S.signIn}</button>
	{:else if kind !== 'loading' && !s.loading}
		<button type="button" onclick={() => void s.load()}>{S.retry}</button>
	{/if}
</div>

<style>
	.message {
		display: grid;
		gap: var(--space-3);
		justify-items: center;
		max-inline-size: 30rem;
		margin-inline: auto;
		padding: var(--space-6) var(--gutter);
		color: var(--color-text-muted);
		text-align: center;
	}
	p {
		margin: 0;
	}
	.small {
		font-size: var(--text-xs);
	}
	:is(a, button) {
		display: inline-grid;
		place-items: center;
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
	}
	:is(a, button):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		:is(a, button) {
			min-block-size: var(--size-tap);
		}
	}
</style>
