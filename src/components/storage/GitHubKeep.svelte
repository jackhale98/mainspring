<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	"Stay signed in": on this device (the default, in IndexedDB) or only for this session (in memory),
	on both sign-in screens (phase-4.md 10.1, 18.2; T15). What it says follows the choice (T15 review N2).
-->
<script lang="ts">
	import type { GitHubFlow } from '../../lib/state/github-flow.svelte';
	import { githubStrings as G } from '../../lib/strings-github';

	interface Props {
		flow: GitHubFlow;
	}
	let { flow }: Props = $props();
	const uid = $props.id();
	const K = G.signIn.keep;
</script>

<fieldset class="keep" data-testid="github-keep">
	<legend>{K.legend}</legend>
	<label
		><input type="radio" name="{uid}-keep" value="device" bind:group={flow.sign.keep} />
		{K.device}</label
	>
	<label
		><input type="radio" name="{uid}-keep" value="session" bind:group={flow.sign.keep} />
		{K.session}</label
	>
	{#if flow.sign.keep === 'session'}<p class="hint">{K.sessionNote}</p>{/if}
</fieldset>

<style>
	.keep {
		display: grid;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		margin-block-end: var(--space-1);
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-control);
	}
	input {
		inline-size: 1.125rem;
		block-size: 1.125rem;
		accent-color: var(--color-accent);
	}
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: var(--leading);
	}
</style>
