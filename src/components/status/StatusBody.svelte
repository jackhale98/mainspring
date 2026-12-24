<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What "Status" opens, in a task's details and in an opened card (ADR-0029): where a group's level comes
	from, the form for a new note, and the task's notes, newest first. The notes are read from the text, so
	a new one is there at once. Each change is one edit and one Undo (tjp/edit/status-notes.ts, which
	loading this also brings); nothing here schedules.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { InspectorActions } from '../../lib/inspector/actions';
	import type { AppState } from '../../lib/state/app.svelte';
	import { browserStorage } from '../../lib/state/storage';
	import { noteText, noteWhen } from '../../lib/status/notes';
	import { statusStrings as S } from '../../lib/strings-status';
	import { noteDate, type WrittenNote } from '../../lib/tjp/edit/status-read';
	import '../../lib/tjp/edit/status-notes';
	import { noteParts } from '../../lib/tjp/edit/status-text';
	import type { EditIntent } from '../../lib/tjp/edit/types';
	import type { SourceRange } from '../../lib/tjp/index';
	import { readWorkPerson } from '../../lib/work/prefs';
	import Icon from '../Icon.svelte';
	import Menu from '../ui/Menu.svelte';
	import LevelShape from './LevelShape.svelte';
	import NoteForm from './NoteForm.svelte';
	import { statusRead } from './read.svelte';

	interface Props {
		app: AppState;
		task: string;
		/** "Show in text"; the shell's own by default. */
		onshow?: ((at: SourceRange) => void) | undefined;
	}
	let { app, task, onshow }: Props = $props();
	const s = statusRead(
		() => app,
		() => task,
	);
	const SHOWN = 3;

	const lowest = $derived(s.levels?.[0]?.id ?? null);
	/** Newest first, each with a key that a newer note does not change. */
	const notes = $derived(
		(s.text?.notes ?? []).map((note, i) => ({ note, key: `${i} ${note.date}` })).reverse(),
	);
	let all = $state(false);
	const listed = $derived(all ? notes : notes.slice(0, SHOWN));
	/** The group's level that comes from a subtask. */
	const below = $derived.by(() => {
		const now = s.current;
		if (!now || now.from === null) return null;
		const level = s.level(now.level);
		const name = app.index?.tasks.get(now.from)?.name ?? now.from;
		return { id: now.from, level, text: S.open(name) };
	});

	const person = (id: string): string => app.index?.resources.get(id)?.name ?? id;
	const taskName = (): string => app.index?.tasks.get(task)?.name ?? task;
	const nameOf = (level: string | null): string => s.level(level)?.name ?? level ?? '';
	const zone = $derived(s.project?.timezone ?? null);
	const when = (n: WrittenNote): string => noteWhen(n.epoch, n.date, zone, Date.now() / 1000);

	const actions = new InspectorActions({ edits: () => app.edits, view: () => null });
	/** False when the edit was refused, so that the form keeps its words; nothing to change is done as well. */
	async function write(intent: EditIntent, text: string): Promise<boolean> {
		const { status } = await actions.edit({ intent, label: { text, approx: false } });
		return status === 'applied' || status === 'noop';
	}

	async function add(text: string, level: string | null): Promise<boolean> {
		const project = s.project;
		const read = s.text;
		const date = project && read && noteDate(project, read.notes, Date.now() / 1000, app.zones);
		if (!date) return false;
		const { headline, details } = noteParts(text);
		const me = readWorkPerson(browserStorage(), app.planKey);
		return write(
			{
				type: 'addStatusNote',
				task,
				note: {
					date: date.date,
					headline: headline || nameOf(level),
					alert: level,
					author: me !== null && app.index?.resources.has(me) ? me : null,
					details,
				},
			},
			S.added(taskName()),
		);
	}

	const ACTIONS = [
		{ id: 'change', label: S.change },
		{ id: 'remove', label: S.remove },
	];
	/** The note in the form. */
	let editing = $state<{ key: string; note: WrittenNote; version: number } | null>(null);
	let root: HTMLDivElement;
	/** Where the focus goes when its control has gone. */
	async function focus(selector: string): Promise<void> {
		await tick();
		(root.querySelector<HTMLElement>(selector) ?? root).focus();
	}
	const moreOf = (key: string): string => `[data-more="${CSS.escape(key)}"]`;

	function change(note: WrittenNote, key: string): void {
		editing = { key, note, version: s.text?.version ?? 0 };
	}
	function cancel(): void {
		const key = editing?.key;
		editing = null;
		if (key) void focus(moreOf(key));
	}
	async function save(text: string, level: string | null): Promise<boolean> {
		if (!editing) return false;
		const { note, version, key } = editing;
		const { headline, details } = noteParts(text);
		// A note without a level keeps none while the lowest stays chosen.
		const alert = note.alert === null && level === lowest ? null : level;
		const done = await write(
			{
				type: 'setStatusNote',
				task,
				at: note.at,
				basedOn: version,
				note: {
					date: note.date,
					headline: headline || nameOf(alert ?? lowest),
					alert,
					author: note.author,
					details: note.markup ? note.details : details,
				},
			},
			S.changed(taskName()),
		);
		if (!done) return false;
		editing = null;
		void focus(moreOf(key));
		return true;
	}
	async function remove(note: WrittenNote): Promise<void> {
		const version = s.text?.version ?? 0;
		await write(
			{ type: 'removeStatusNote', task, at: note.at, basedOn: version },
			S.removed(taskName()),
		);
		void focus('textarea');
	}
</script>

<div class="status" bind:this={root} tabindex="-1" data-testid="status">
	{#if below}
		<button type="button" class="below" onclick={() => app.selectTask(`task:${below.id}`)}>
			{#if below.level}<LevelShape level={below.level} />{/if}
			<span>{below.text}</span>
			<Icon name="chevronRight" size={16} />
		</button>
	{/if}
	{#if !app.readOnly}
		{#if s.project}
			<!-- One form at a time: what was typed here stays while a note is changed. -->
			<div hidden={editing !== null}>
				<NoteForm levels={s.levels} start={s.current?.level ?? null} action={S.add} onsend={add} />
			</div>
		{:else}
			<p class="hint">{S.notScheduled}</p>
		{/if}
	{/if}
	{#if notes.length > 0}
		<ul>
			{#each listed as { note, key } (key)}
				{@const level = s.level(note.alert)}
				{@const name = level?.name ?? note.alert ?? ''}
				<li>
					{#if editing?.key === key}
						<NoteForm
							levels={s.levels}
							start={note.alert ?? lowest}
							initial={note.markup ? note.headline : noteText(note, name)}
							action={S.save}
							focus
							oncancel={cancel}
							onsend={save}
						/>
						{#if note.markup}<p class="hint">{S.formatted}</p>{/if}
					{:else}
						<div class="note">
							<span class="mark" role="img" aria-label={name} title={name}>
								{#if level}<LevelShape {level} />{/if}
							</span>
							<div class="body">
								<p class="headline">{note.headline}</p>
								{#if note.details}<p class="details">{note.details}</p>{/if}
								<p class="meta">
									{[note.author === null ? null : person(note.author), when(note)]
										.filter(Boolean)
										.join(' · ')}
								</p>
							</div>
							{#if !note.locked && !app.readOnly}
								<Menu
									items={ACTIONS}
									label={S.more(note.headline)}
									align="end"
									onselect={(id) => (id === 'change' ? change(note, key) : void remove(note))}
								>
									{#snippet trigger({ attrs, toggle })}
										<button
											type="button"
											class="more"
											data-more={key}
											aria-label={S.more(note.headline)}
											title={S.more(note.headline)}
											onclick={toggle}
											{...attrs}
										>
											<Icon name="more" size={18} />
										</button>
									{/snippet}
								</Menu>
							{/if}
						</div>
						{#if note.locked}
							<p class="hint under">
								{S.locked}
								<button
									type="button"
									class="link"
									onclick={() => (onshow ? onshow(note.at) : app.shell?.showInText(note.at))}
									>{S.showInText}</button
								>
							</p>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
		{#if notes.length > listed.length}
			<button type="button" class="link all" onclick={() => (all = true)}>
				{S.showAll(notes.length)}
			</button>
		{/if}
	{/if}
</div>

<style>
	.status {
		display: grid;
		gap: var(--space-3);
		min-inline-size: 0;
		font-size: var(--text-sm);
	}
	.status:focus {
		outline: none;
	}
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		padding-block: var(--space-2);
		border-block-start: 1px solid var(--color-border);
	}
	.note {
		display: flex;
		gap: var(--space-2);
	}
	.mark {
		flex: none;
		display: grid;
		place-items: center;
		inline-size: 1rem;
		block-size: 1.5em;
	}
	.body {
		flex: 1 1 auto;
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	p {
		margin: 0;
	}
	.headline {
		font-weight: 600;
	}
	.details {
		white-space: pre-line;
	}
	.meta,
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.under {
		padding-inline-start: 1.5rem;
	}
	button {
		font: inherit;
		cursor: pointer;
	}
	.more {
		flex: none;
		display: grid;
		place-items: center;
		inline-size: var(--size-control);
		block-size: var(--size-control);
		margin-block-start: -0.375rem;
		margin-inline-end: -0.5rem;
		padding: 0;
		border: 0;
		border-radius: var(--radius-pill);
		background: none;
		color: var(--color-text-muted);
	}
	.more:hover,
	.more:global([aria-expanded='true']) {
		background: var(--color-row-hover);
		color: var(--color-text);
	}
	.link {
		min-block-size: var(--size-control);
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
	}
	.hint .link {
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
	}
	.all {
		justify-self: start;
	}
	.below {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		text-align: start;
	}
	.below span {
		flex: 1 1 auto;
		min-inline-size: 0;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
