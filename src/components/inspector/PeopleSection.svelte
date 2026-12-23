<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The people booked on a task (phase-2.md 9.3 "People chips"): the engine's allocations joined
	with the text's. A person written on this task can be replaced (R7, "Replace with…": a native
	picker laid over the chip, as the plan chip does) or removed (R6); one that comes from a parent
	task is listed and says so. A picker adds another person. The edits are the Gantt's own
	actions (`assign`, `unassign`, `replace-person`), so the toast and the undo entry read the same
	whichever view made them.
-->
<script lang="ts">
	import type { PersonChip } from '../../lib/inspector/person-options';
	import { assignable, type TaskDetails } from '../../lib/inspector/task';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { fieldStrings as T } from '../../lib/strings-details';
	import { getInspector } from './context';
	import { depth } from './depth.svelte';
	import Icon from '../Icon.svelte';
	import Select from '../ui/Select.svelte';

	let { d }: { d: TaskDetails } = $props();
	const ctx = getInspector();
	const { app, actions } = ctx;
	const uid = $props.id();

	const everyone = $derived(app.index ? assignable(app.index) : []);
	// The chips with their options; the last ones read stay while the index catches up with an edit.
	const Depth = $derived(depth());
	let kept: { readonly id: string; readonly chips: readonly PersonChip[] } | null = null;
	const chips = $derived.by((): readonly PersonChip[] => {
		const read = Depth?.peopleChips(app, d) ?? null;
		if (read) kept = { id: d.id, chips: read };
		// Never another task's.
		return (
			(kept?.id === d.id ? kept.chips : null) ?? d.people.map((p) => ({ ...p, options: null }))
		);
	});
	/** Whose options are open, on which task. */
	let shown = $state<{ readonly task: string; readonly person: string } | null>(null);
	const opened = $derived(
		chips.find((p) => shown?.task === d.id && p.id === shown.person && p.options !== null) ?? null,
	);
	const here = $derived(new Set(chips.map((p) => p.id)));
	const others = (p: PersonChip) =>
		everyone.filter(
			(r) => r.id !== p.id && !here.has(r.id) && !p.options?.alternatives.includes(r.id),
		);
	const free = $derived(everyone.filter((r) => !here.has(r.id)));

	const ok = async (p: Promise<{ status: string }>): Promise<boolean> =>
		(await p).status === 'applied';
	const remove = (p: PersonChip) =>
		ok(actions.action({ type: 'unassign', task: d.id, resource: p.id }));
	const replace = (p: PersonChip, to: string) =>
		to === '' ? false : ok(actions.action({ type: 'replace-person', task: d.id, from: p.id, to }));
	const add = (id: string) =>
		id === '' ? false : ok(actions.action({ type: 'assign', task: d.id, resource: id }));
</script>

{#snippet picker(variant: 'field' | 'overlay')}
	<Select
		id="{uid}-add"
		{variant}
		aria-label={T.personAdd}
		value=""
		options={[
			{ value: '', label: T.personAdd },
			...free.map((r) => ({ value: r.id, label: r.name })),
		]}
		onchange={async (v, select) => {
			const done = await add(v);
			// The overlay has no text of its own to go back to; the list starts at the top again.
			if (variant === 'overlay') select.value = '';
			return done;
		}}
	/>
{/snippet}

<div class="people">
	{#if app.needsPeople === d.id}
		<p class="needed" role="status" data-testid="people-needed">
			{everyone.length === 0 ? S.peopleNoneYet : T.peopleNeeded}
		</p>
	{:else if chips.length === 0}
		<p class="none">{T.peopleNone}</p>
	{:else}
		<ul class="chips">
			{#each chips as p (p.id)}
				<li class="chip" class:inherited={!p.own} class:open={opened?.id === p.id}>
					{#if Depth && p.options && app.index}
						{@const text = Depth.chipText(app.index, p)}
						<button
							type="button"
							class="name"
							aria-expanded={opened?.id === p.id}
							aria-controls={opened?.id === p.id ? `${uid}-options` : undefined}
							aria-label={T.person.open(text)}
							onclick={() => (shown = opened?.id === p.id ? null : { task: d.id, person: p.id })}
						>
							{text}<span class="caret" aria-hidden="true">▾</span>
						</button>
					{:else}
						<span>{p.name}</span>
					{/if}
					{#if p.own}
						{#if others(p).length > 0}
							<span class="replace">
								<span aria-hidden="true">⇄</span>
								<Select
									variant="overlay"
									value=""
									aria-label={T.personReplace(p.name)}
									title={T.personReplace(p.name)}
									options={[
										{ value: '', label: T.personReplace(p.name) },
										...others(p).map((r) => ({ value: r.id, label: r.name })),
									]}
									onchange={async (v, select) => {
										await replace(p, v);
										select.value = '';
									}}
								/>
							</span>
						{/if}
						<button
							type="button"
							class="x"
							aria-label={T.personRemove(p.name)}
							title={T.personRemove(p.name)}
							onclick={() => void remove(p)}>×</button
						>
					{:else}
						<span class="from">{T.personFromParent}</span>
					{/if}
				</li>
			{/each}
		</ul>
		{#if Depth && opened}
			<!-- One panel for each person: nothing of the last one's stays in its fields. -->
			{#key opened.id}
				<Depth.PersonOptions id="{uid}-options" task={d.id} person={opened} />
			{/key}
		{/if}
	{/if}
	{#if free.length > 0}
		{#if ctx.short}
			{@render picker('field')}
		{:else}
			<!-- As the dependencies' Add under it: the native list opens from the words. -->
			<span class="add">
				<Icon name="plus" size={16} stroke={2.2} />
				<span aria-hidden="true">{T.personAdd}</span>
				{@render picker('overlay')}
			</span>
		{/if}
	{/if}
</div>

<style>
	.people {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-block-size: 28px;
		padding: 0 var(--space-1) 0 var(--space-3);
		border-radius: var(--radius-pill);
		background: var(--color-badge-bg);
		color: var(--color-badge-text);
		font-size: var(--text-sm);
	}
	.chip.inherited {
		padding-inline: var(--space-3);
		border: 1px dashed var(--color-border-strong);
		background: transparent;
	}
	.chip.open {
		background: var(--color-row-selected);
		font-weight: 600;
	}
	/* The name opens the options: as tall as the chip, so the finger's target is the chip's. */
	.chip:has(> button.name) {
		padding-inline-start: 0;
	}
	button.name {
		display: inline-flex;
		align-items: center;
		align-self: stretch;
		gap: var(--space-1);
		padding: 0;
		padding-inline-start: var(--space-3);
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	button.name:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.caret {
		color: var(--color-text-muted);
		font-size: 0.75em;
	}
	button.name[aria-expanded='true'] .caret {
		transform: rotate(180deg);
	}
	button.name:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.from,
	.none {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	/* The picker is a real <select> over the glyph: it opens the native list, and its name is the
	   action ("Replace Ana with…"). */
	.needed {
		margin: 0;
		padding-inline-start: var(--space-3);
		border-inline-start: 3px solid var(--color-accent);
		font-size: var(--text-sm);
		line-height: var(--leading);
	}
	.replace {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		inline-size: 24px;
		block-size: 24px;
		border-radius: 50%;
	}
	.replace:hover {
		background: var(--color-row-hover);
	}
	.replace:focus-within {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.add {
		position: relative;
		display: inline-flex;
		align-items: center;
		align-self: flex-start;
		gap: var(--space-2);
		min-block-size: var(--size-control);
		border-radius: var(--radius-sm);
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.add:hover > span {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.add:focus-within {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.x {
		inline-size: 24px;
		block-size: 24px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: inherit;
		font: inherit;
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
	}
	.x:hover {
		background: var(--color-row-hover);
	}
	.x:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		.x,
		.replace {
			inline-size: var(--size-tap);
			block-size: var(--size-tap);
		}
		.chip {
			min-block-size: var(--size-tap);
		}
		button.name {
			min-inline-size: var(--size-tap);
		}
	}
</style>
