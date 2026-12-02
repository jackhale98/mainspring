<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The device flow's screen (phase-4.md 7.3, 18.2; T15), where the build has a relay: the code from the
	relay in the monospace face, Copy code, and an "Open GitHub" link that opens github.com/login/device in
	a new tab (`rel=noopener noreferrer`; the address is the provider's constant, never what the relay
	says). The page waits and goes on by itself (github-signin.svelte.ts `beginDevice`); an ended flow
	(expired, denied, failed) offers a new code. The heading takes the focus when the screen opens.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { GitHubFlow } from '../../lib/state/github-flow.svelte';
	import { githubStrings as G } from '../../lib/strings-github';
	import GitHubNote from './GitHubNote.svelte';
	import { problemText } from './sign-in-text';

	interface Props {
		flow: GitHubFlow;
	}
	let { flow }: Props = $props();

	const uid = $props.id();
	const S = G.signIn;
	const s = $derived(flow.sign);
	let heading: HTMLHeadingElement | undefined = $state();
	let copied = $state<'idle' | 'done' | 'failed'>('idle');
	/** Minutes the code still works, read when the code arrives. */
	const minutes = $derived(
		s.device ? Math.max(1, Math.round((s.device.expiresAt - Date.now()) / 60_000)) : 0,
	);

	$effect(() => {
		void tick().then(() => heading?.focus());
	});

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
</script>

<div class="device" data-testid="github-device">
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
	{#if s.problem}
		<GitHubNote kind="error" text={problemText(s.problem)} testid="github-signin-problem" />
	{/if}
	<div class="pair">
		{#if s.problem}
			<button type="button" class="primary" onclick={() => void s.beginDevice()}
				>{S.device.newCode}</button
			>
		{/if}
		<button type="button" class="secondary" onclick={() => s.back()}>{S.device.cancel}</button>
	</div>
</div>

<style>
	.device {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	h3:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: var(--leading);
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
	.pair {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
