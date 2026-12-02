<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Signing in to GitHub, the first step of the GitHub sheet (phase-4.md 7.3, 10.1, 11.1, 18.2; T15):
	the accounts signed in on this device (continue as one, sign one out), then the two ways to sign
	in, "Sign in with GitHub" (the device flow, only where the build has a relay) and "Use a token
	instead" (always). What it holds and does is lib/state/github-signin.svelte.ts; this draws it.

	- **The token field** is `type=password`, `autocomplete=off`, with no name, so no password
	  manager offers to save it. It is emptied, in the state and in the field, the moment Sign in is
	  pressed; the token is in no attribute, text or message of this page after that, whatever the
	  answer. A refused token says what to change on GitHub (`tokenProblem`), never the token.
	- **The device code** is shown large in the monospace face, with Copy code and an "Open GitHub" link
	  that opens github.com/login/device in a new tab (`rel=noopener noreferrer`; the address is the
	  constant of the provider, never what the relay says). The page waits and goes on by itself.
	- **Reconnect** shows only these two ways, with why the sign-in is needed.
	- **Focus** goes to the screen's heading when the screen changes, so a screen reader hears it.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { GitHubFlow } from '../../lib/state/github-flow.svelte';
	import type { SignInProblem } from '../../lib/state/github-signin.svelte';
	import { GITHUB_APP_SETTINGS, githubStrings as G } from '../../lib/strings-github';
	import Icon from '../Icon.svelte';
	import GitHubNote from './GitHubNote.svelte';

	interface Props {
		flow: GitHubFlow;
		/** The device is online (`Online`). */
		online: boolean;
	}
	let { flow, online }: Props = $props();

	const uid = $props.id();
	const ids = { token: `${uid}-token`, error: `${uid}-error`, hint: `${uid}-hint` };
	const S = G.signIn;
	const s = $derived(flow.sign);

	let token = $state('');
	let field: HTMLInputElement | undefined = $state();
	let heading: HTMLHeadingElement | undefined = $state();
	let empty = $state(false);
	let copied = $state<'idle' | 'done' | 'failed'>('idle');
	/** Minutes the device code still works, read once when the code arrives. */
	const minutes = $derived(
		s.device ? Math.max(1, Math.round((s.device.expiresAt - Date.now()) / 60_000)) : 0,
	);

	// The heading takes the focus when the screen changes (not at the first screen: the sheet's own).
	let shown = '';
	$effect(() => {
		if (!s.loaded) return;
		const now = s.screen;
		if (shown !== '' && shown !== now) void tick().then(() => heading?.focus());
		shown = now;
	});

	function problemText(p: SignInProblem): string {
		switch (p.kind) {
			case 'token':
				return p.problems.map((x) => G.tokenProblem(x)).join(' ');
			case 'failed':
				return G.failure(p.error);
			case 'other-account':
				return S.otherAccount(p.login);
			case 'denied':
				return S.device.denied;
			case 'expired':
				return S.device.expired;
		}
	}

	/** The lead under the heading: why a sign-in is needed. */
	const lead = $derived.by(() => {
		const repo = flow.reconnectRepo;
		if (flow.mode === 'reconnect' && repo) return S.reconnect[flow.why](repo);
		return flow.mode === 'save' ? S.lead.save : S.lead.open;
	});

	function submit(e: SubmitEvent): void {
		e.preventDefault();
		if (s.busy) return;
		const typed = token.trim();
		if (typed === '') {
			empty = true;
			field?.focus();
			return;
		}
		empty = false;
		// Gone from the state and the field before anything is asked: nothing keeps the text.
		token = '';
		if (field) field.value = '';
		void s.withToken(typed);
	}

	async function copy(): Promise<void> {
		const code = s.device?.code;
		if (!code) return;
		try {
			await navigator.clipboard.writeText(code);
			copied = 'done';
		} catch {
			copied = 'failed';
		}
		setTimeout(() => (copied = 'idle'), 4000);
	}

	const kindLabel = (kind: 'app' | 'token', keep: 'device' | 'session'): string =>
		`${S.accounts.kind[kind]} · ${S.accounts.keep[keep]}`;
</script>

{#snippet keepChoice()}
	<fieldset class="keep" data-testid="github-keep">
		<legend>{S.keep.legend}</legend>
		<label
			><input type="radio" name="{uid}-keep" value="device" bind:group={flow.sign.keep} />
			{S.keep.device}</label
		>
		<label
			><input type="radio" name="{uid}-keep" value="session" bind:group={flow.sign.keep} />
			{S.keep.session}</label
		>
		{#if s.keep === 'session'}<p class="hint">{S.keep.sessionNote}</p>{/if}
	</fieldset>
{/snippet}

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
				onclick={() => void s.beginDevice()}
			>
				<span class="name">{S.choose.device}</span>
				<span class="sub">{S.choose.deviceHint}</span>
			</button>
			<button type="button" class="secondary big" data-action="token" onclick={() => s.showToken()}>
				<span class="name">{S.choose.token}</span>
				<span class="sub">{S.choose.tokenHint}</span>
			</button>
		</div>
		{@render keepChoice()}
		{@render problem()}
	{:else if s.screen === 'device'}
		<h3 tabindex="-1" bind:this={heading}>{S.device.heading}</h3>
		{#if s.device === null && s.problem === null}
			<GitHubNote kind="loading" text={S.device.starting} />
		{:else if s.device}
			<ol class="steps">
				{#each S.device.steps as step (step)}<li>{step}</li>{/each}
			</ol>
			<div class="code-box">
				<span class="label" id="{uid}-code">{S.device.code}</span>
				<p class="code" aria-labelledby="{uid}-code" data-testid="device-code">{s.device.code}</p>
				<div class="pair">
					<button type="button" class="secondary" onclick={copy} data-action="copy-code"
						>{S.device.copy}</button
					>
					<a
						class="link-button primary"
						href={s.device.uri}
						target="_blank"
						rel="noopener noreferrer"
						data-action="open-github"
						>{S.device.open}<span class="sr-only">. {S.device.opensNewTab}</span></a
					>
				</div>
				<p class="hint" role="status" data-testid="device-copy-status">
					{copied === 'done' ? S.device.copied : copied === 'failed' ? S.device.copyFailed : ''}
				</p>
			</div>
			{#if s.device.phase !== 'over'}
				<p class="waiting" role="status" data-testid="device-status" data-phase={s.device.phase}>
					<span class="spin" aria-hidden="true"></span>
					{s.device.phase === 'slow' ? S.device.slow : S.device.waiting}
				</p>
				<p class="hint">{S.device.valid(minutes)}</p>
			{/if}
		{/if}
		{@render problem()}
		<div class="pair">
			{#if s.problem}
				<button type="button" class="primary" onclick={() => void s.beginDevice()}
					>{S.device.newCode}</button
				>
			{/if}
			<button type="button" class="secondary" onclick={() => s.back()}>{S.device.cancel}</button>
		</div>
	{:else}
		{@render signedOutNote()}
		<h3 tabindex="-1" bind:this={heading}>{S.token.heading}</h3>
		<p class="lead" data-testid="github-lead">{lead}</p>
		<form class="form" novalidate onsubmit={submit} data-testid="github-token-form">
			<div class="field">
				<label for={ids.token}>{S.token.label}</label>
				<input
					id={ids.token}
					bind:this={field}
					bind:value={token}
					type="password"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					inputmode="text"
					class="input"
					required
					aria-required="true"
					aria-invalid={empty || s.problem !== null}
					aria-describedby="{ids.hint}{empty ? ` ${ids.error}` : ''}"
					disabled={s.busy}
					oninput={() => (empty = false)}
				/>
				<p class="hint" id={ids.hint}>{S.token.hint}</p>
				{#if empty}<p class="error" id={ids.error} role="alert">{S.token.empty}</p>{/if}
			</div>
			<p class="hint">{G.tokenPermissions}</p>
			<p class="hint">{S.token.where}</p>
			<p class="hint">{S.token.probe}</p>
			{@render keepChoice()}
			{@render problem()}
			{#if s.readOnlyRepos.length > 0}<p class="hint" role="status">
					{S.token.readOnly(s.readOnlyRepos)}
				</p>{/if}
			<div class="pair">
				<button type="submit" class="primary" aria-disabled={s.busy ? 'true' : undefined}
					>{s.busy ? S.token.checking : S.token.submit}</button
				>
			</div>
		</form>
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
	.big {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		padding-block: var(--space-3);
		text-align: start;
		border-radius: var(--radius-md);
	}
	.big .sub {
		font-weight: 400;
		font-size: var(--text-xs);
		opacity: 0.9;
	}
	.keep {
		display: grid;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		border: 0;
	}
	.keep legend {
		padding: 0;
		margin-block-end: var(--space-1);
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	.keep label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-control);
	}
	.keep input {
		inline-size: 1.125rem;
		block-size: 1.125rem;
		accent-color: var(--color-accent);
	}
	.steps {
		margin: 0;
		padding-inline-start: 1.25rem;
		line-height: var(--leading);
	}
	.code-box {
		display: grid;
		justify-items: start;
		gap: var(--space-2);
		padding: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
	}
	.label {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	.code {
		margin: 0;
		font-family: var(--font-mono);
		font-size: 1.75rem;
		font-weight: 700;
		letter-spacing: 0.12em;
		user-select: all;
	}
	.link-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		text-decoration: none;
	}
	.waiting {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
	}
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
	.form {
		display: grid;
		gap: var(--space-3);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-inline-size: 0;
	}
	label {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	.keep label {
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 400;
		letter-spacing: 0;
	}
	.error {
		margin: 0;
		color: var(--color-ruby-ink);
		font-size: var(--text-xs);
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
