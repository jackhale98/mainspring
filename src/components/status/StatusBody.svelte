<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What "Status" opens, in a task's details and in an opened card (ADR-0029): where a group's level comes
	from, the form for a new note, and the task's notes, newest first. The notes are read from the text, so
	a new one is there at once. Each change is one edit and one Undo (tjp/edit/status-notes.ts, which
	loading this also brings); nothing here schedules. Words that are not sent yet are kept
	(drafts.svelte.ts), and a note that is being changed is found by what it says, never by its place:
	other notes come and go while the form is open.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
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
	import { Change, draftOf } from './drafts.svelte';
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
	/** Newest first, each with a key that a note of another date does not change. */
	const notes = $derived.by(() => {
		const dates = new Map<string, number>();
		return (s.text?.notes ?? [])
			.map((note) => {
				const n = dates.get(note.date) ?? 0;
				dates.set(note.date, n + 1);
				return { note, key: `${note.date} ${n}` };
			})
			.reverse();
	});
	const draft = $derived(draftOf(app.workspace ?? app, task));
	/** The note that is being changed, where it is now; null when it is not there as it was. */
	const edited = $derived.by(() => {
		const was = draft.change?.note;
		const same = (n: WrittenNote): boolean =>
			n.date === was?.date &&
			n.headline === was.headline &&
			n.details === was.details &&
			n.alert === was.alert &&
			!n.locked;
		return notes.find(({ note }) => same(note)) ?? null;
	});
	let all = $state(false);
	/** A read-only tab has no buttons that work: it shows them all. */
	const listed = $derived(
		all || app.readOnly ? notes : notes.filter((n, i) => i < SHOWN || n === edited),
	);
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
	/** False when the edit was refused: its words stay. Nothing to change is done as well. */
	async function write(intent: EditIntent, text: string): Promise<boolean> {
		const { status } = await actions.edit({ intent, label: { text, approx: false } });
		return status === 'applied' || status === 'noop';
	}

	/** A note that was written and that the index does not have yet: the next one is dated after it. */
	let sent: { readonly task: string; readonly epoch: number; readonly version: number } | null =
		null;
	async function add(text: string, level: string | null): Promise<void> {
		const project = s.project;
		const read = s.text;
		const known = sent?.task === task && sent.version === read?.version ? [sent] : [];
		const date =
			project && read && noteDate(project, [...read.notes, ...known], Date.now() / 1000, app.zones);
		if (!date) return;
		const { headline, details } = noteParts(text);
		const me = readWorkPerson(browserStorage(), app.planKey);
		const from = draft;
		const done = await write(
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
		if (!done) return;
		sent = { task: from.task, epoch: date.epoch, version: read.version };
		from.add.clear();
		from.moved = false;
		// Its button is off now.
		if (from === draft && draft.change === null) void focus(next());
	}

	const ACTIONS = [
		{ id: 'change', label: S.change },
		{ id: 'remove', label: S.remove },
	];
	let root: HTMLDivElement;
	/** Where the focus goes when its control has gone. */
	async function focus(selector: string | null): Promise<void> {
		await tick();
		((selector && root.querySelector<HTMLElement>(selector)) || root).focus();
	}
	/** The new note's field; on a phone that would open the keyboard. */
	const next = (): string | null =>
		matchMedia('(pointer: coarse)').matches ? null : '.new textarea';
	const moreOf = (key: string): string => `[data-more="${CSS.escape(key)}"]`;

	/** "Change" was pressed here: its field takes the focus, but not when a kept form comes back. */
	let pressed = $state(false);
	let saving = $state(false);
	function change(note: WrittenNote): void {
		pressed = true;
		draft.change = new Change(note);
	}
	function cancel(): void {
		const key = edited?.key;
		draft.change = null;
		if (key) void focus(moreOf(key));
	}
	// The note was changed or removed elsewhere, or its adding undone: what was typed is not lost with it.
	$effect(() => {
		const gone = draft.change && !edited && !saving && s.text;
		if (gone) untrack(() => draft.keep());
	});
	// A change that nothing was typed for is not kept.
	$effect(() => {
		const d = draft;
		return () => {
			if (d.change?.empty) d.change = null;
			pressed = false;
		};
	});
	async function save(text: string, level: string | null): Promise<void> {
		const from = draft;
		if (!edited || !s.text) return;
		const { note, key } = edited;
		const { headline, details } = noteParts(text);
		// A note without a level keeps none while the lowest stays chosen.
		const alert = note.alert === null && level === lowest ? null : level;
		saving = true;
		const done = await write(
			{
				type: 'setStatusNote',
				task,
				at: note.at,
				basedOn: s.text.version,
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
		if (done) from.change = null;
		saving = false;
		if (done) void focus(moreOf(key));
	}
	async function remove(note: WrittenNote): Promise<void> {
		const version = s.text?.version ?? 0;
		await write(
			{ type: 'removeStatusNote', task, at: note.at, basedOn: version },
			S.removed(taskName()),
		);
		void focus(next());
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
			<div class="new" hidden={draft.change !== null}>
				{#if draft.moved}<p class="hint" role="status">{S.moved}</p>{/if}
				<NoteForm
					words={draft.add}
					levels={s.levels}
					start={s.current?.level ?? null}
					action={S.add}
					onsend={add}
				/>
			</div>
		{:else}
			<p class="hint">{S.notScheduled}</p>
		{/if}
	{/if}
	{#if notes.length > 0}
		<ul>
			{#each listed as shown (shown.key)}
				{@const { note, key } = shown}
				{@const level = s.level(note.alert)}
				{@const name = level?.name ?? note.alert ?? ''}
				<li>
					{#if draft.change && shown === edited && !app.readOnly}
						<NoteForm
							words={draft.change}
							levels={s.levels}
							start={note.alert ?? lowest}
							initial={note.markup ? note.headline : noteText(note, name)}
							action={S.save}
							focus={pressed}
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
									onselect={(id) => (id === 'change' ? change(note) : void remove(note))}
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
	.new:not([hidden]) {
		display: grid;
		gap: var(--space-2);
		min-inline-size: 0;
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
