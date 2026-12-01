<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The "New file…" form (phase-4.md 21; T27b), the body of NewFileDialog.svelte (a bottom Sheet on a
	tablet and a phone, a Popover on a desktop): Name (`.tji` added when the last part has no
	extension), "What it is for" (People and settings, or Tasks, each with its explanation), Cancel
	and Create.

	It checks as the name is typed (state/new-file.ts: the name against the plan's files, then the
	edit API's own answer for the include line), says the problem in one sentence under the field,
	in the place of the hint (one polite status line, tied to the field with aria-describedby), and
	keeps Create disabled while there is one, so that nothing is created for a name or a place the
	plan would refuse. A name that is only unfinished ("people." on its way to "people.tji": a wrong
	suffix, an invalid path) is called wrong after a pause of 400 ms or when the field is left, not
	while it is typed; the other problems are said at once. Enter in the name creates. `open` is true while the dialog is shown: each time it turns true the form starts again
	and the name field takes the focus.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { AppState } from '../lib/state/app.svelte';
	import {
		completeName,
		createNewFile,
		newFileIssue,
		type NewFileIssue,
	} from '../lib/state/new-file';
	import { newFileStrings as N } from '../lib/strings-newfile';
	import type { IncludeKind } from '../lib/tjp/edit/types';

	interface Props {
		app: AppState;
		open: boolean;
		/** Counts the times the popover was shown: a showing starts the form again as `open` does. */
		showings?: number;
		onclose: () => void;
	}
	let { app, open, showings = 0, onclose }: Props = $props();

	const uid = $props.id();
	const ids = { name: `${uid}-name`, note: `${uid}-note`, kind: `${uid}-kind` };
	const KINDS: readonly IncludeKind[] = ['people', 'tasks'];
	/** How long a name that is not finished yet may stay quiet (module comment). */
	const PAUSE_MS = 400;
	/** The problems of a name that is still being typed: "people." is on its way to "people.tji". */
	const UNFINISHED = new Set(['bad-suffix', 'invalid']);

	let raw = $state('');
	let kind = $state<IncludeKind>('people');
	/** An answer Create got after the checks passed (the plan changed under the dialog). */
	let late = $state<NewFileIssue | null>(null);
	/** Create is under way, or has made the file: the checks stop (the new file would be "taken"). */
	let busy = $state(false);
	/** The person paused or left the field: an unfinished name may be called wrong now. */
	let paused = $state(true);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let field: HTMLInputElement | undefined = $state();

	const empty = $derived(raw.trim() === '');
	const name = $derived(completeName(raw));
	const issue = $derived.by((): NewFileIssue | null => {
		if (empty || busy) return null;
		// The files of the plan are read here so that a change of them checks the name again.
		void app.files;
		return newFileIssue(app, name, kind);
	});
	/** What is said: an unfinished name stays quiet until the pause, but Create waits for it. */
	const shown = $derived(
		issue !== null && UNFINISHED.has(issue.code) && !paused ? null : (issue ?? late),
	);

	function typed(): void {
		late = null;
		paused = false;
		clearTimeout(timer);
		timer = setTimeout(() => (paused = true), PAUSE_MS);
	}
	function settle(): void {
		clearTimeout(timer);
		paused = true;
	}
	$effect(() => () => clearTimeout(timer));

	$effect(() => {
		void showings;
		if (!open) return;
		raw = '';
		kind = 'people';
		late = null;
		busy = false;
		settle();
		void tick().then(() => requestAnimationFrame(() => field?.focus({ preventScroll: true })));
	});

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		// A dialog that is sliding away (Escape, then Enter) makes nothing.
		if (busy || !open || empty) return;
		settle();
		if (issue !== null) return;
		busy = true;
		let made = false;
		try {
			const result = await createNewFile(app, name, kind);
			if (result.status === 'refused') {
				late = result.issue;
				field?.focus();
				return;
			}
			made = true;
			onclose();
		} finally {
			// Once made, `busy` stays until the dialog opens again, so that the name does not
			// meet the file it just made while the dialog slides away.
			if (!made) busy = false;
		}
	}
</script>

<form class="form" novalidate onsubmit={submit} data-testid="new-file-form">
	<p class="lead">{N.lead}</p>
	<div class="field">
		<label for={ids.name}>{N.name}</label>
		<input
			id={ids.name}
			bind:this={field}
			bind:value={raw}
			type="text"
			class="input"
			required
			aria-required="true"
			aria-invalid={shown !== null}
			aria-describedby={ids.note}
			autocomplete="off"
			autocapitalize="none"
			autocorrect="off"
			spellcheck="false"
			placeholder={N.namePlaceholder}
			oninput={typed}
			onblur={settle}
		/>
		<!-- One line in one place: the sentence takes the hint's, so that nothing moves. -->
		<p
			class="note"
			class:problem={shown !== null}
			id={ids.note}
			role="status"
			data-testid={shown !== null ? 'new-file-problem' : 'new-file-hint'}
		>
			{shown !== null
				? shown.message
				: !empty && name !== raw.trim()
					? N.createdAs(name)
					: N.nameHint}
		</p>
	</div>
	<fieldset class="kinds">
		<legend>{N.kind}</legend>
		{#each KINDS as k (k)}
			<label class="kind" class:on={kind === k}>
				<input
					type="radio"
					name={ids.kind}
					value={k}
					checked={kind === k}
					aria-describedby="{ids.kind}-{k}"
					onchange={() => (kind = k)}
				/>
				<span class="text">
					<span class="label">{N.kinds[k].label}</span>
					<span class="explain" id="{ids.kind}-{k}">{N.kinds[k].hint}</span>
				</span>
			</label>
		{/each}
	</fieldset>
	<div class="buttons">
		<button type="button" class="secondary" onclick={onclose}>{N.cancel}</button>
		<button type="submit" class="primary" disabled={busy || empty || issue !== null}>
			{N.create}
		</button>
	</div>
</form>

<style>
	.form {
		display: grid;
		gap: var(--space-4);
	}
	.lead {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.note {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.note.problem {
		color: var(--color-ruby-ink);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-inline-size: 0;
	}
	.field > label,
	legend {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	.input {
		inline-size: 100%;
		min-inline-size: 0;
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font-family: var(--font-mono);
		/* 16 px at least, so that iOS does not zoom when a field takes the focus. */
		font-size: max(16px, var(--text-md));
	}
	.input:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.input[aria-invalid='true'] {
		border-color: var(--color-ruby);
	}
	.kinds {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		border: 0;
		min-inline-size: 0;
	}
	legend {
		padding: 0;
		margin-block-end: var(--space-1);
	}
	.kind {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		min-block-size: var(--size-tap);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.kind.on {
		border-color: var(--color-accent);
		background: var(--color-row-hover);
	}
	.kind:focus-within {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.kind input {
		flex: none;
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin: 0.1rem 0 0;
		accent-color: var(--color-accent);
	}
	.text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-inline-size: 0;
	}
	.label {
		color: var(--color-text);
		font-size: var(--text-md);
		font-weight: 600;
	}
	.explain {
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	button {
		min-block-size: var(--size-tap);
		padding-inline: var(--space-6);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}
	button:hover {
		background: var(--color-row-hover);
	}
	button.primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button.primary:hover {
		background: var(--color-accent-hover);
	}
	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
