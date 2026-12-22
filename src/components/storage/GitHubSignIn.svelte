<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Signing in to GitHub, the first step of the GitHub sheet (phase-4.md 7.3, 10.1, 11.1, 18.2; T15):
	the accounts signed in on this device (continue as one, sign one out), then the two ways to sign
	in, "Sign in with GitHub" (GitHub's own page and back, or the device flow, GitHubDevice.svelte, where the
	relay cannot finish that; only where the build has a relay)
	and "Use a token instead" (GitHubToken.svelte, always). What it holds and does is
	lib/state/github-signin.svelte.ts; this draws the screens and the account list.

	- **Reconnect** shows only the two ways, with why the sign-in is needed and which account must
	  sign in (T15 review N3).
	- **Focus** goes to the screen's heading when the screen changes (after the accounts are read), so a
	  screen reader hears it.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { GitHubFlow } from '../../lib/state/github-flow.svelte';
	import { GITHUB_APP_SETTINGS, githubStrings as G } from '../../lib/strings-github';
	import Icon from '../Icon.svelte';
	import GitHubDevice from './GitHubDevice.svelte';
	import GitHubKeep from './GitHubKeep.svelte';
	import GitHubNote from './GitHubNote.svelte';
	import GitHubToken from './GitHubToken.svelte';
	import { problemText } from './sign-in-text';

	interface Props {
		flow: GitHubFlow;
		/** The device is online (`Online`). */
		online: boolean;
	}
	let { flow, online }: Props = $props();

	const S = G.signIn;
	const s = $derived(flow.sign);
	let heading: HTMLHeadingElement | undefined = $state();

	// The heading takes the focus when the screen changes (not at the first screen: the sheet's own).
	let shown = '';
	$effect(() => {
		if (!s.loaded) return;
		const now = s.screen;
		if (shown !== '' && shown !== now) void tick().then(() => heading?.focus());
		shown = now;
	});

	/** The lead under the heading: why a sign-in is needed. */
	const lead = $derived.by(() => {
		const repo = flow.reconnectRepo;
		if (flow.mode === 'reconnect' && repo) {
			return S.reconnect[flow.why](repo, flow.reconnectLogin);
		}
		return flow.mode === 'save' ? S.lead.save : S.lead.open;
	});

	const kindLabel = (kind: 'app' | 'token', keep: 'device' | 'session'): string =>
		`${S.accounts.kind[kind]} · ${S.accounts.keep[keep]}`;
</script>

{#snippet problem()}
	{#if s.problem}
		<GitHubNote kind="error" text={problemText(s.problem)} testid="github-signin-problem" />
	{/if}
{/snippet}

{#snippet signedOutNote()}
	{#if s.signedOut}
		<p class="hint" role="status" data-testid="github-signed-out">
			{S.accounts.signOutNote}
			{#if s.signedOut === 'app'}
				<a href={GITHUB_APP_SETTINGS} target="_blank" rel="noopener noreferrer"
					>{S.accounts.reviewApp}<span class="sr-only">. {S.device.opensNewTab}</span></a
				>
			{/if}
		</p>
	{/if}
{/snippet}

<div class="signin" data-testid="github-signin" data-screen={s.loaded ? s.screen : 'loading'}>
	{#if !s.loaded}
		<GitHubNote kind="loading" text={S.accounts.loading} />
	{:else if s.screen === 'web'}
		<GitHubNote kind="loading" text={S.choose.finishing} />
	{:else if s.screen === 'accounts'}
		{@render signedOutNote()}
		<h3 tabindex="-1" bind:this={heading}>{S.accounts.heading}</h3>
		<ul class="accounts">
			{#each s.accounts as a (a.account)}
				<li data-account={a.login}>
					<button
						type="button"
						class="row"
						disabled={!online && !a.usable}
						onclick={() => (a.usable ? flow.use(a) : s.showAnother())}
					>
						<span class="text">
							<span class="name">{a.usable ? S.accounts.continueAs(a.login) : a.login}</span>
							<span class="sub">{a.usable ? kindLabel(a.kind, a.keep) : S.accounts.expired}</span>
						</span>
						<Icon name="chevronRight" size={16} />
					</button>
					<button
						type="button"
						class="plain"
						aria-label={S.accounts.signOut(a.login)}
						onclick={() => void s.signOut(a.account)}>{S.accounts.signOut(a.login)}</button
					>
				</li>
			{/each}
		</ul>
		<button type="button" class="secondary" onclick={() => s.showAnother()}
			>{S.accounts.another}</button
		>
		{@render problem()}
	{:else if s.screen === 'choose'}
		{@render signedOutNote()}
		<h3 tabindex="-1" bind:this={heading}>{S.choose.heading}</h3>
		<p class="lead" data-testid="github-lead">{lead}</p>
		<div class="methods">
			<button
				type="button"
				class="primary big"
				data-action="device"
				aria-disabled={s.busy ? 'true' : undefined}
				onclick={() => void s.begin()}
			>
				<span class="name">{S.choose.device}</span>
				<span class="sub"
					>{s.busy ? S.choose.going : s.web ? S.choose.webHint : S.choose.deviceHint}</span
				>
			</button>
			<button type="button" class="secondary big" data-action="token" onclick={() => s.showToken()}>
				<span class="name">{S.choose.token}</span>
				<span class="sub">{S.choose.tokenHint}</span>
			</button>
		</div>
		{#if s.web}
			<button type="button" class="plain" data-action="code" onclick={() => void s.beginDevice()}
				>{S.choose.code}</button
			>
		{/if}
		<GitHubKeep {flow} />
		{@render problem()}
	{:else if s.screen === 'device'}
		<GitHubDevice {flow} />
	{:else}
		{@render signedOutNote()}
		<h3 tabindex="-1" bind:this={heading}>{S.token.heading}</h3>
		<GitHubToken {flow} {lead} />
	{/if}
	{#if s.canBack && s.screen !== 'device'}
		<div class="pair">
			<button type="button" class="plain" onclick={() => s.back()}>{G.buttons.back}</button>
		</div>
	{/if}
</div>

<style>
	.signin {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	h3:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.lead,
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		line-height: var(--leading);
	}
	.hint {
		font-size: var(--text-xs);
	}
	.accounts {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.accounts li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.accounts .row {
		flex: 1 1 14rem;
	}
	.methods {
		display: grid;
		gap: var(--space-2);
	}
	/* Title and hint centred, over the sheet's own pill. */
	.methods .big.big {
		display: grid;
		justify-items: center;
		gap: 2px;
		padding-block: var(--space-3);
		border-radius: var(--radius-md);
		text-align: center;
	}
	.big .sub {
		font-weight: 400;
		font-size: var(--text-xs);
		opacity: 0.9;
		text-wrap: balance;
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
