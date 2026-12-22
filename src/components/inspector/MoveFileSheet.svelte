<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	"Move to file…" (phase-4.md 38), a lazy chunk behind the button in a task's and a person's
	details: the plan's files and "New file…" as radio buttons, one status line that says what the move
	does or why it cannot be done, Cancel and Move. The line is the edit API's own answer
	(state/move-file.ts), asked for the file that is picked, and Move waits for a yes. A name that is
	only unfinished ("people." on its way to "people.tji") is not called wrong while the field has it.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import {
		moveAnswer,
		moveTargets,
		moveToFile,
		type MoveFileAnswer,
	} from '../../lib/state/move-file';
	import { completeName } from '../../lib/state/new-file';
	import { moveFileStrings as M } from '../../lib/strings-movefile';
	import { newFileStrings as N } from '../../lib/strings-newfile';
	import Sheet from '../Sheet.svelte';
	import { getInspector } from './context';

	const { app } = getInspector();
	const uid = $props.id();
	const NEW = '';

	const asked = $derived(app.inspector.moving);
	/** What was asked last: the sheet keeps its content while it slides away. */
	let held = $state.raw<typeof asked>(null);
	let picked = $state<string>(NEW);
	let raw = $state('');
	/** The field was left, or the typing rests: an unfinished name may be called wrong now. */
	let left = $state(false);
	let rest: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(rest));
	let busy = $state(false);
	/** An answer Move got after the check passed (the plan changed under the dialog). */
	let late = $state.raw<MoveFileAnswer | null>(null);

	const sym = $derived.by(() => {
		if (held === null) return null;
		return (held.kind === 'task' ? app.index?.tasks : app.index?.resources)?.get(held.id) ?? null;
	});
	const name = $derived(sym?.name ?? sym?.localId ?? held?.id ?? '');
	/** Kept while a move is under way: the declaration is in its new file by then. */
	let own = $state('');
	$effect.pre(() => {
		if (!busy && sym) own = sym.decl.block.file;
	});
	const targets = $derived.by(() => {
		void app.files;
		return own === '' ? [] : moveTargets(app, own);
	});

	$effect.pre(() => {
		if (asked === null) return;
		untrack(() => {
			held = asked;
			busy = false;
			raw = '';
			left = false;
			late = null;
			const s = (asked.kind === 'task' ? app.index?.tasks : app.index?.resources)?.get(asked.id);
			picked = (s && moveTargets(app, s.decl.block.file)[0]) || NEW;
		});
	});

	const file = $derived(picked === NEW ? completeName(raw) : picked);
	const unfinished = $derived(picked === NEW && raw.trim() === '');
	let answer = $state.raw<MoveFileAnswer | null>(null);
	// The check reads the whole plan again, so it waits until the typing rests.
	$effect(() => {
		const [what, to, isNew] = [held, file, picked === NEW];
		void app.index;
		answer = null;
		if (asked === null || what === null || busy || unfinished) return;
		const t = setTimeout(() => (answer = moveAnswer(app, what, to, isNew)), isNew ? 250 : 0);
		return () => clearTimeout(t);
	});
	const issue = $derived((late ?? answer)?.issue ?? null);
	const quiet = $derived(issue !== null && !left && ['bad-suffix', 'invalid'].includes(issue.code));
	const status = $derived.by(() => {
		if (unfinished) return N.nameHint;
		if (issue !== null) return quiet ? N.nameHint : issue.message;
		if (answer === null) return '';
		const made = picked === NEW && file !== raw.trim() ? `${N.createdAs(file)}. ` : '';
		return made + (answer.reordered ? M.reordered : M.kept);
	});

	const close = (): void => void (app.inspector.moving = null);
	function pick(to: string): void {
		picked = to;
		late = null;
	}
	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		left = true;
		if (busy || asked === null || held === null || unfinished) return;
		busy = true;
		const r = await moveToFile(app, held, name, file, picked === NEW);
		if (r.issue === null) return close();
		late = r;
		busy = false;
	}
</script>

{#snippet choice(value: string, label: string, hint: string | null)}
	<label class="choice">
		<input
			type="radio"
			name="{uid}-file"
			{value}
			checked={picked === value}
			onchange={() => pick(value)}
		/>
		<span class="text">
			<span class:path={value !== NEW}>{label}</span>
			{#if hint}<span class="hint">{hint}</span>{/if}
		</span>
	</label>
{/snippet}

<Sheet open={asked !== null} side="bottom" title={M.title(name)} testid="move-file" onclose={close}>
	<form class="form" novalidate onsubmit={submit}>
		<p class="lead">{M.lead(own)}</p>
		<fieldset>
			<legend>{M.files}</legend>
			{#each targets as path (path)}
				{@render choice(path, path, path === app.workspace?.snapshot().entry ? M.main : null)}
			{/each}
			{@render choice(NEW, M.newFile, M.newFileHint)}
		</fieldset>
		{#if picked === NEW}
			<div class="field">
				<label for="{uid}-name">{N.name}</label>
				<input
					id="{uid}-name"
					type="text"
					bind:value={raw}
					aria-invalid={issue !== null && !quiet}
					aria-describedby="{uid}-status"
					autocomplete="off"
					autocapitalize="none"
					autocorrect="off"
					spellcheck="false"
					placeholder={held?.kind === 'resource' ? N.namePlaceholder : 'tasks.tji'}
					oninput={() => {
						late = null;
						left = false;
						clearTimeout(rest);
						rest = setTimeout(() => (left = true), 600);
					}}
					onblur={() => (left = true)}
				/>
			</div>
		{/if}
		<p
			class="status"
			class:problem={issue !== null && !quiet}
			id="{uid}-status"
			role="status"
			data-testid="move-file-status"
		>
			{status}
		</p>
		<div class="buttons">
			<button type="button" onclick={close}>{M.cancel}</button>
			<button
				type="submit"
				class="primary"
				disabled={busy || unfinished || answer === null || issue !== null}>{M.move}</button
			>
		</div>
	</form>
</Sheet>

<style>
	.form {
		display: grid;
		gap: var(--space-4);
		max-inline-size: 36rem;
		margin-inline: auto;
	}
	p {
		margin: 0;
		font-size: var(--text-sm);
	}
	.lead,
	.status {
		color: var(--color-text-muted);
	}
	/* Two lines are kept free, so that an answer never moves the buttons. */
	.status {
		min-block-size: 3em;
	}
	.status.problem {
		color: var(--color-ruby-ink);
	}
	fieldset {
		display: grid;
		margin: 0;
		padding: 0;
		border: 0;
		min-inline-size: 0;
	}
	legend,
	.field > label {
		padding: 0;
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
	}
	.choice {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-tap);
		padding-block: var(--space-2);
		border-block-end: 1px solid var(--color-border);
		cursor: pointer;
	}
	.choice input {
		flex: none;
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	/* For the keyboard only: a tap needs no box around what it picked. */
	.choice input:focus-visible {
		outline: none;
	}
	.choice:has(input:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.text {
		display: grid;
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.path {
		font-family: var(--font-mono);
		font-size: var(--text-sm);
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.field {
		display: grid;
		gap: var(--space-1);
	}
	.field input {
		inline-size: 100%;
		min-block-size: var(--size-tap);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font-family: var(--font-mono);
		/* 16 px at least, so that iOS does not zoom when the field takes the focus. */
		font-size: max(16px, var(--text-md));
	}
	.field input[aria-invalid='true'] {
		border-color: var(--color-ruby);
	}
	.field input:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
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
