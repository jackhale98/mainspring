<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The GitHub accounts signed in on this device, in Settings (phase-4.md 11.1, 31; T17). It is T15's
	account list and not a second one: the same `SignInState` reads them (lib/state/github-signin.svelte.ts:
	the credential store, "needs signing in again" from `auth.usable`) and signs one out, and the words
	are strings-github.ts's (`signIn.accounts`). Only what is different is here: a row has no "Continue
	as", since Settings does not open a repository, so it names the account, how it is signed in and
	that it needs signing in again, and offers Sign out. Signing in is the GitHub sheet's.
-->
<script lang="ts">
	import type { SignInState } from '../../lib/state/github-signin.svelte';
	import { GITHUB_APP_SETTINGS, githubStrings as G } from '../../lib/strings-github';
	import { settingsStrings as S } from '../../lib/strings-settings';
	import { problemText } from './sign-in-text';

	interface Props {
		sign: SignInState;
	}
	let { sign }: Props = $props();
	const A = G.signIn.accounts;
</script>

<div class="accounts" data-testid="settings-accounts" data-loaded={sign.loaded}>
	{#if !sign.loaded}
		<p class="hint" role="status">{A.loading}</p>
	{:else if sign.accounts.length === 0}
		<p data-testid="settings-no-account">{S.github.none}</p>
		<p class="hint">{S.github.noneHint}</p>
	{:else}
		<ul>
			{#each sign.accounts as a (a.account)}
				<li data-account={a.login}>
					<span class="text">
						<span class="name">{a.login}</span>
						<span class="sub"
							>{a.usable
								? `${A.kind[a.kind]} · ${A.keep[a.keep]}`
								: `${A.kind[a.kind]} · ${A.expired}`}</span
						>
					</span>
					<button
						type="button"
						aria-label={A.signOut(a.login)}
						onclick={() => void sign.signOut(a.account)}>{S.github.signOut}</button
					>
				</li>
			{/each}
		</ul>
		<p class="hint">{S.github.signOutHint}</p>
	{/if}
	{#if sign.signedOut}
		<p class="hint" role="status" data-testid="settings-signed-out">
			{A.signOutNote}
			{#if sign.signedOut === 'app'}
				<a href={GITHUB_APP_SETTINGS} target="_blank" rel="noopener noreferrer"
					>{A.reviewApp}<span class="sr-only">. {G.signIn.device.opensNewTab}</span></a
				>
			{/if}
		</p>
	{/if}
	{#if sign.problem}
		<p class="problem" role="alert" data-testid="settings-accounts-problem">
			{problemText(sign.problem)}
		</p>
	{/if}
</div>

<style>
	.accounts {
		display: grid;
		gap: var(--space-2);
	}
	p {
		margin: 0;
		line-height: var(--leading);
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	ul {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
	}
	.text {
		display: flex;
		flex-direction: column;
		min-inline-size: 0;
	}
	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.sub {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: var(--leading);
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
	button:focus-visible,
	a:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	a {
		color: inherit;
	}
	.problem {
		color: var(--color-ruby-ink);
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
</style>
