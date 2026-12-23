<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A task's links (phase-2.md 9.3 "Dependencies"; phase-4.md 46): "Dependencies" lists what the task depends
	on, "Successors" the tasks that wait for it. A row is the other task: its name, which opens it, when
	it runs, its id, and the type and the gap when the link has one. The arrow at its end opens what can
	be done with the link: the type (phase-5.md release 6), the gap (`setDependsGap`), its own details
	and Remove (R4, `unlink`). The links are the schedule's (the engine says
	which exist and their gaps) joined with the text's sites (which say where they are written and
	whether the editor can change them). A link written with a macro is shown and left to the text.
	Each list ends with a button that adds one with the dependency picker (polish item 11).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { GanttAction } from '../../lib/gantt/intents';
	import type { PickRole } from '../../lib/inspector/depends-picker';
	import { dependsBlocks } from '../../lib/inspector/depends-blocks';
	import type { Detent } from '../../lib/inspector/detent';
	import { gapEdit } from '../../lib/inspector/edit';
	import type { LinkFact } from '../../lib/inspector/links';
	import { rowFacts } from '../../lib/state/outline-facts';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { fieldStrings as T } from '../../lib/strings-details';
	import type { TaskId } from '../../lib/tjp/index';
	import Icon from '../Icon.svelte';
	import LazyMount from '../app/LazyMount.svelte';
	import CommitInput from './CommitInput.svelte';
	import { getInspector } from './context';
	import { depth } from './depth.svelte';

	interface Props {
		/** The task whose links these are. */
		task: TaskId;
		waitsFor: readonly LinkFact[];
		followedBy: readonly LinkFact[];
		/** That side alone, in its row of the short details (which names it). */
		only?: PickRole;
	}
	let { task, waitsFor, followedBy, only }: Props = $props();
	const { app, actions, showInText, openTask, openLink } = getInspector();
	const uid = $props.id();

	// The Add buttons open the dependency picker (DependsPicker.svelte, a lazy chunk fetched when
	// one is first pressed). One is open at a time; Escape and a made link close it and give the
	// focus back to its button. The Health panel asks for one through `app.openDependencyPicker`.
	let open = $state<PickRole | null>(null);
	let failed = $state(false);
	let deps: HTMLDivElement | undefined = $state();
	/** The sheet's height before the picker opened it to full, to give back when it closes. */
	let heldDetent: Detent | null = null;
	const buttons: Partial<Record<PickRole, HTMLButtonElement>> = $state({});
	const linked = $derived({
		predecessor: new Set<TaskId>(waitsFor.map((l) => l.pred)),
		successor: new Set<TaskId>(followedBy.map((l) => l.succ)),
	});
	const act = async (a: GanttAction): Promise<string> => (await actions.action(a)).status;
	// In the details sheet (a phone, a tablet) the picker needs room: the sheet goes to full height
	// while it is open and gets back the height it had (unless the person has changed it since).
	$effect(() => {
		const isOpen = open !== null;
		untrack(() => {
			const inSheet = deps?.closest('dialog.sheet') != null;
			if (isOpen && inSheet && heldDetent === null && app.inspector.detent !== 'full') {
				heldDetent = app.inspector.detent;
				app.inspector.detent = 'full';
			} else if (!isOpen && heldDetent !== null) {
				if (app.inspector.detent === 'full') app.inspector.detent = heldDetent;
				heldDetent = null;
			}
		});
	});
	function toggle(role: PickRole): void {
		failed = false;
		open = open === role ? null : role;
	}
	function close(role: PickRole, refocus: boolean): void {
		if (open === role) open = null;
		if (refocus) buttons[role]?.focus();
	}
	$effect(() => {
		const p = app.inspector.pick;
		if (!p || p.task !== task) return;
		untrack(() => {
			// A request the selection has left is dropped, not shown.
			if (p.serial === app.selection.serial) {
				failed = false;
				open = p.role;
			}
			app.inspector.pick = null;
		});
	});

	/** The key of the link whose options show. */
	let shown = $state<string | null>(null);
	/** When the other task runs, as the Plan tab says it. */
	const factsOf = $derived(rowFacts(app.run?.lastGood?.result ?? null, app.index));

	const ok = async (p: Promise<{ status: string }>): Promise<boolean> =>
		(await p).status === 'applied';
	const remove = (l: LinkFact) => ok(actions.action({ type: 'unlink', link: l.ref }));
	const setGap = (l: LinkFact) => (text: string) =>
		ok(actions.edit(gapEdit(l, l.gap?.kind ?? 'gaplength', text)));
	/** Rows by their two tasks, so that one keeps its place and the focus when its type changes; two
	 *  tasks can have a second link of another type. */
	const keyed = (links: readonly LinkFact[]): { key: string; l: LinkFact }[] => {
		const seen = new Set<string>();
		return links.map((l) => {
			const pair = `${l.pred}>${l.succ}`;
			const key = seen.has(pair) ? `${pair} ${l.type}` : pair;
			seen.add(pair);
			return { key, l };
		});
	};
	const textAt = (l: LinkFact) => l.ref.sites.find((s) => s.textOnly)?.statement ?? null;
</script>

{#snippet row(key: string, l: LinkFact, other: string, otherId: string)}
	{@const dates = factsOf(otherId).dates}
	<li class="row" class:shown={shown === key}>
		<div class="line">
			<button type="button" class="task" onclick={() => openTask(otherId)}>
				<span class="name">{other}</span>
				<!-- The TaskJuggler id, as the table's Dependencies and Successors cells show on hover. -->
				<span class="sub"
					>{#if dates}<span class="dates">{dates}</span>{/if}<code class="id">{otherId}</code></span
				>
			</button>
			{#if l.type !== 'finish-start'}<span class="tag">{T.dependency.type[l.type]}</span>{/if}
			{#if l.state === 'pending'}<span class="tag">{T.dependency.pending}</span>
			{:else if l.gap}<span class="tag gap">{T.dependency.gapTag(l.gap.text)}</span>{/if}
			<button
				type="button"
				class="more"
				aria-expanded={shown === key}
				aria-label={T.dependency.options(other)}
				onclick={() => (shown = shown === key ? null : key)}
			>
				<Icon name="chevronDown" size={16} />
			</button>
		</div>
		{#if shown === key}
			<div class="tools">
				{#if l.editable}
					{@const Type = depth()?.LinkType}
					{#if Type}<Type link={l} inline />{/if}
					<label class="field">
						<span aria-hidden="true">{S.field.gap}</span>
						<CommitInput
							id="{uid}-gap"
							value={l.gap?.text ?? ''}
							label={T.dependency.gapFor(l.predName)}
							placeholder={T.dependency.gapPlaceholder}
							mono
							oncommit={setGap(l)}
						/>
					</label>
				{:else}
					{@const at = textAt(l)}
					<p class="note">{T.dependency.engineOnly}</p>
					{#if at}
						<button type="button" class="tool" onclick={() => showInText(at)}>{S.showInText}</button
						>
					{/if}
				{/if}
				<button
					type="button"
					class="tool"
					aria-label={T.dependency.open(other)}
					onclick={() => openLink(l.pred, l.succ)}>{T.dependency.details}</button
				>
				{#if l.editable}
					<button
						type="button"
						class="tool remove"
						aria-label={T.dependency.remove(other)}
						onclick={() => void remove(l)}>{T.dependency.removeLink}</button
					>
				{/if}
			</div>
		{/if}
	</li>
{/snippet}

{#snippet side(role: PickRole, title: string, label: string, links: readonly LinkFact[])}
	{@const before = role === 'predecessor'}
	<!-- One side alone stands in a section that has its name (TaskPanel.svelte). -->
	{#if !only}<h4>{title}</h4>{/if}
	{#if links.length > 0}
		<ul>
			{#each keyed(links) as { key, l } (key)}
				{@render row(key, l, before ? l.predName : l.succName, before ? l.pred : l.succ)}
			{/each}
		</ul>
	{/if}
	<button
		type="button"
		class="add"
		data-depends-add={role}
		aria-expanded={open === role}
		aria-controls={open === role ? `${uid}-${role}` : undefined}
		bind:this={buttons[role]}
		onclick={() => toggle(role)}
	>
		<Icon name="plus" size={16} stroke={2.2} />
		{label}
	</button>
	<LazyMount
		when={open !== null}
		load={() => import('./DependsPicker.svelte')}
		props={{
			id: `${uid}-${role}`,
			open: open === role,
			role,
			task,
			outline: app.outline,
			linked: linked[role],
			act,
			blocks: () => {
				const ws = app.workspace?.snapshot();
				return ws && app.index ? dependsBlocks(ws, app.index, task, role) : undefined;
			},
			onclose: (refocus: boolean) => close(role, refocus),
		}}
		onfail={() => {
			open = null;
			failed = true;
		}}
	/>
{/snippet}

<div class="deps" bind:this={deps}>
	{#if only !== 'successor'}
		{@render side('predecessor', S.section.waitsFor, T.dependency.addWaitsFor, waitsFor)}
	{/if}
	{#if only !== 'predecessor'}
		{@render side('successor', S.section.followedBy, T.dependency.addFollowedBy, followedBy)}
	{/if}
	{#if failed}<p class="none" role="status">{T.dependency.pickerFailed}</p>{/if}
</div>

<style>
	.deps {
		display: flex;
		flex-direction: column;
	}
	h4 {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	/* The second side, under the first one's Add button. */
	h4:not(:first-child) {
		margin-block-start: var(--space-3);
	}
	/* The row names the side; the heading stays for a screen reader. */
	:global([data-row]) h4 {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	/* A plain list with a line between its rows: no box in the box of the details. */
	.row {
		border-block-end: 1px solid var(--color-border);
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.task {
		display: grid;
		flex: 1;
		gap: 2px;
		min-inline-size: 0;
		padding: var(--space-2) 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.task:hover .name {
		color: var(--color-accent);
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.name {
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.3;
		overflow-wrap: anywhere;
	}
	.sub {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-2);
		align-items: baseline;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.dates {
		white-space: nowrap;
	}
	.id {
		font-family: var(--font-mono, monospace);
		overflow-wrap: anywhere;
	}
	.tag,
	.note,
	.none {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.tag {
		flex: none;
	}
	.gap {
		padding: 2px var(--space-2);
		border-radius: var(--radius-sm);
		background: var(--color-surface-sunken);
		color: var(--color-text);
	}
	.more {
		display: grid;
		flex: none;
		place-items: center;
		inline-size: var(--size-control);
		min-block-size: var(--size-control);
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	@media (hover: hover) {
		.more:hover {
			background: var(--color-row-hover);
		}
	}
	.more[aria-expanded='true'] :global(svg) {
		rotate: 180deg;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		padding-block: var(--space-1) var(--space-3);
	}
	.field {
		display: flex;
		flex: 1 0 100%;
		align-items: center;
		gap: var(--space-3);
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.field > span:first-child {
		min-inline-size: 2.25rem;
	}
	.tool {
		flex: 1 1 auto;
		min-block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.tool:hover {
		background: var(--color-row-hover);
	}
	.remove {
		color: var(--color-ruby-ink);
	}
	.add {
		display: flex;
		align-items: center;
		align-self: flex-start;
		gap: var(--space-2);
		min-block-size: var(--size-control);
		padding: var(--space-1) 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		text-align: start;
		cursor: pointer;
	}
	.add:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.task:focus-visible,
	.more:focus-visible,
	.add:focus-visible,
	.tool:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		.task,
		.more,
		.add,
		.tool {
			min-block-size: var(--size-tap);
		}
		.more {
			inline-size: var(--size-tap);
		}
	}
</style>
