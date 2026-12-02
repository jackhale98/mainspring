<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	"Use a token instead" (phase-4.md 7.3, 10.1, 18.2; T15): the token field, what to choose on GitHub,
	the stay-signed-in choice and Sign in.

	- **No password manager.** A password field in a form makes Chrome and Safari offer to save what is
	  typed, whatever `autocomplete` says, which would keep the token outside the credential store and
	  defeat "only for this session" (10.1; T15 review M1). So there is no `<form>` (Enter is handled
	  here) and the field is `type=text` drawn masked with `-webkit-text-security` (Chromium, WebKit),
	  with `autocomplete=off`, `autocapitalize=off`, `spellcheck=false` and the hints the popular
	  managers read (`data-1p-ignore`, `data-lpignore`, `data-bwignore`). Where the browser cannot mask
	  text (no `text-security`), it falls back to `type=password`. A "Show the token" toggle (an
	  accessible `aria-pressed` button) lets a person check a paste; its default is hidden.
	- **Emptied at once.** The text is in the field only until Sign in or Enter: the state and the field
	  are emptied before anything is asked, so the token is in no attribute, text, message or log after
	  that, whatever the answer. A refused token says what to change on GitHub, never the token.
-->
<script lang="ts">
	import type { GitHubFlow } from '../../lib/state/github-flow.svelte';
	import { githubStrings as G } from '../../lib/strings-github';
	import GitHubKeep from './GitHubKeep.svelte';
	import GitHubNote from './GitHubNote.svelte';
	import { problemText } from './sign-in-text';

	interface Props {
		flow: GitHubFlow;
		lead: string;
	}
	let { flow, lead }: Props = $props();

	const uid = $props.id();
	const ids = { token: `${uid}-secret`, error: `${uid}-error`, hint: `${uid}-hint` };
	const S = G.signIn;
	const s = $derived(flow.sign);

	let token = $state('');
	let field: HTMLInputElement | undefined = $state();
	let empty = $state(false);
	let shown = $state(false);
	/** The browser can draw text masked (Chromium and WebKit); else the field is a password field. */
	const masks =
		typeof CSS !== 'undefined' &&
		(CSS.supports('-webkit-text-security', 'disc') || CSS.supports('text-security', 'disc'));

	function submit(): void {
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

	function onkeydown(e: KeyboardEvent): void {
		if (e.key !== 'Enter' || e.isComposing) return;
		e.preventDefault();
		submit();
	}
</script>

<div class="form" data-testid="github-token-form">
	<p class="lead" data-testid="github-lead">{lead}</p>
	<div class="field">
		<label for={ids.token}>{S.token.label}</label>
		<div class="entry">
			<input
				id={ids.token}
				bind:this={field}
				bind:value={token}
				type={masks || shown ? 'text' : 'password'}
				class="input"
				class:masked={masks && !shown}
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				spellcheck="false"
				inputmode="text"
				data-1p-ignore
				data-lpignore="true"
				data-bwignore="true"
				data-form-type="other"
				aria-required="true"
				aria-invalid={empty || s.problem !== null}
				aria-describedby="{ids.hint}{empty ? ` ${ids.error}` : ''}"
				disabled={s.busy}
				oninput={() => (empty = false)}
				{onkeydown}
			/>
			<button
				type="button"
				class="plain"
				aria-pressed={shown}
				aria-controls={ids.token}
				aria-label={S.token.show}
				onclick={() => (shown = !shown)}>{S.token.showShort}</button
			>
		</div>
		<p class="hint" id={ids.hint}>{s.keep === 'session' ? S.token.hintSession : S.token.hint}</p>
		{#if empty}<p class="error" id={ids.error} role="alert">{S.token.empty}</p>{/if}
	</div>
	<p class="hint">{G.tokenPermissions}</p>
	<p class="hint">{S.token.where}</p>
	<p class="hint">{S.token.probe}</p>
	<GitHubKeep {flow} />
	{#if s.problem}
		<GitHubNote kind="error" text={problemText(s.problem)} testid="github-signin-problem" />
	{/if}
	{#if s.readOnlyRepos.length > 0}<p class="hint" role="status">
			{S.token.readOnly(s.readOnlyRepos)}
		</p>{/if}
	<div class="pair">
		<button
			type="button"
			class="primary"
			data-action="sign-in"
			aria-disabled={s.busy ? 'true' : undefined}
			onclick={submit}>{s.busy ? S.token.checking : S.token.submit}</button
		>
	</div>
</div>

<style>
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
	.entry {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.entry .input {
		flex: 1 1 auto;
		min-inline-size: 0;
	}
	/* "Show" keeps its width beside the field: it wrapped to "Sho / w" on an iPhone (T15 merge). */
	.entry button {
		flex: none;
		white-space: nowrap;
	}
	/* Drawn as dots, but a text field: no password manager offers to save it (module comment). */
	.masked {
		-webkit-text-security: disc;
	}
	label {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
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
