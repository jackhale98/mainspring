<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One conflict of the conflict view (phase-4.md 8.3; T16): what each side has, the choices as a radio
	group, a sentence on what the chosen one leaves out, and for Edit… a text field with both versions
	in view. An attribute shows You, GitHub and Before as short columns; a block, a run of text or a
	file shows the two line blocks side by side (stacked on a phone, by the view's width), with the
	version before under a disclosure.

	It only shows and asks: the choice is `ConflictFlow.pick` and the text is the pure view model's
	(lib/sync/conflict-view.ts); nothing here builds the resolved text.
-->
<script lang="ts">
	import {
		commentDropped,
		editOf,
		effectOf,
		linesOf,
		seedSide,
		staleEdit,
		startOf,
		type ConflictGroup,
	} from '../../lib/sync/conflict-view';
	import type { ConflictItem } from '../../lib/sync/conflict-view';
	import type { ConflictFlow } from '../../lib/sync/conflict-flow.svelte';
	import { conflictStrings as S } from '../../lib/strings-conflict';
	import Icon from '../Icon.svelte';

	interface Props {
		flow: ConflictFlow;
		group: ConflictGroup;
		item: ConflictItem;
	}
	let { flow, group, item }: Props = $props();

	const uid = $props.id();
	const c = $derived(item.conflict);
	const pick = $derived(flow.drafts.picks.get(c.id) ?? null);
	const place = $derived(flow.place);
	const theirsName = $derived(S.side.theirs[place]);
	const attribute = $derived(group.kind === 'attributes');
	const name = $derived(
		attribute ? S.choose.attribute(item.label, group.title) : S.choose.other(group.title),
	);
	/** A scrolling block can be reached from the keyboard (axe: scrollable-region-focusable). */
	const LONG = 12;

	/** Deleted where the base had the text, else it was never there. */
	const empty = (text: string | null): string =>
		text !== null ? S.none.noLines : c.base !== null ? S.none.deleted : S.none.absent;
</script>

{#snippet side(who: string, key: string, text: string | null, titled = true)}
	{@const lines = linesOf(text)}
	<div class="side" data-side={key}>
		{#if titled}<svelte:element this={attribute ? 'h5' : 'h4'}>{who}</svelte:element>{/if}
		{#if text === null || lines.length === 0}
			<p class="none" data-testid="conflict-{key}">{empty(text)}</p>
		{:else if lines.length > LONG}
			<!-- A block that scrolls is a named region the keyboard can reach (axe scrollable-region-focusable). -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<pre
				data-testid="conflict-{key}"
				tabindex="0"
				role="region"
				aria-label={S.region(name, who)}>{lines.join('\n')}</pre>
		{:else}
			<pre data-testid="conflict-{key}">{lines.join('\n')}</pre>
		{/if}
	</div>
{/snippet}

<div
	class="item"
	data-testid="conflict-item"
	data-conflict-id={c.id}
	data-kind={c.subject.kind}
	data-pick={pick ?? ''}
>
	{#if attribute}<h4 id="{uid}-h">{item.label}</h4>{/if}
	<div class="sides" data-shape={attribute ? 'attribute' : 'block'}>
		{@render side(S.side.mine, 'mine', c.ours)}
		{@render side(theirsName, 'theirs', c.theirs)}
		{#if attribute}
			{@render side(S.side.before, 'before', c.base)}
		{/if}
	</div>
	{#if !attribute && c.base !== null}
		<details class="before">
			<summary>{S.side.before}</summary>
			{@render side(S.side.before, 'before', c.base, false)}
		</details>
	{/if}
	<div
		class="choices"
		role="radiogroup"
		aria-label={name}
		aria-describedby="{uid}-effect"
		data-testid="conflict-choices"
	>
		{#each item.picks as p (p)}
			<label class="choice" data-pick={p} data-checked={pick === p ? '' : undefined}>
				<input
					type="radio"
					name="{uid}-pick"
					value={p}
					checked={pick === p}
					onchange={() => flow.pick(c, p)}
				/>
				<span class="mark" aria-hidden="true"
					>{#if pick === p}<Icon name="check" size={14} />{/if}</span
				>
				<span>{S.choose[p]}</span>
			</label>
		{/each}
	</div>
	<p class="effect" id="{uid}-effect" data-testid="conflict-effect">
		{effectOf(c, pick, place)}
	</p>
	{#if pick === 'edit'}
		<div class="edit" data-testid="conflict-edit">
			<label for="{uid}-text">{S.edit.label}</label>
			<textarea
				id="{uid}-text"
				value={editOf(flow.drafts, c)}
				oninput={(e) => flow.type(c, e.currentTarget.value)}
				rows={Math.min(12, Math.max(3, linesOf(editOf(flow.drafts, c)).length + 1))}
				spellcheck="false"
				autocapitalize="off"
				autocomplete="off"
				aria-describedby="{uid}-edit-hint"></textarea>
			<p class="hint" id="{uid}-edit-hint">
				{S.edit.hint(seedSide(c) === 'theirs' && c.only !== 'theirs')}
			</p>
			{#if staleEdit(flow.drafts, c)}<p class="hint warn" data-testid="conflict-stale">
					{S.edit.changed}
				</p>{/if}
			{#if commentDropped(editOf(flow.drafts, c), flow.shapes.get(c.id))}<p
					class="hint warn"
					data-testid="conflict-inline"
				>
					{S.edit.inlineComment}
				</p>{/if}
			<div class="starts">
				<button type="button" onclick={() => flow.type(c, startOf(c, 'ours'))}
					>{S.edit.startMine}</button
				>
				<button type="button" onclick={() => flow.type(c, startOf(c, 'theirs'))}
					>{S.edit.startTheirs(theirsName)}</button
				>
				{#if item.picks.includes('both')}
					<button type="button" onclick={() => flow.type(c, startOf(c, 'both'))}
						>{S.edit.startBoth}</button
					>
				{/if}
				{#if c.atOurs}
					<button type="button" onclick={() => flow.showInText(c)}>{S.edit.showInText}</button>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.item {
		display: grid;
		gap: var(--space-2);
		padding-block-start: var(--space-3);
		border-block-start: 1px solid var(--color-border);
		min-inline-size: 0;
	}
	.item:first-child {
		padding-block-start: 0;
		border-block-start: 0;
	}
	h4,
	h5 {
		margin: 0;
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}
	.side :is(h4, h5) {
		color: var(--color-text-muted);
		font-weight: 600;
	}
	.item > h4 {
		font-family: var(--font-mono);
		color: var(--color-text);
	}
	.sides {
		display: grid;
		gap: var(--space-2);
		/* Under about 36 rem of view the sides are stacked: yours above theirs on a phone. */
		grid-template-columns: minmax(0, 1fr);
	}
	@container conflict (min-width: 34rem) {
		.sides {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.sides[data-shape='attribute'] {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.side {
		display: grid;
		align-content: start;
		gap: var(--space-1);
		min-inline-size: 0;
	}
	pre,
	.none {
		margin: 0;
		padding: var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		line-height: var(--leading);
	}
	pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-block-size: 14rem;
		overflow: auto;
	}
	pre:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.none {
		color: var(--color-text-muted);
		font-family: inherit;
		font-style: italic;
	}
	.side[data-side='mine'] pre,
	.side[data-side='mine'] .none {
		border-inline-start: 4px solid var(--color-steel);
	}
	.side[data-side='theirs'] pre,
	.side[data-side='theirs'] .none {
		border-inline-start: 4px solid var(--color-brass-deep);
	}
	.before summary {
		display: flex;
		align-items: center;
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	/* The disclosure's own marker went with `display: flex`: a chevron says it opens. */
	.before summary::before {
		content: '';
		inline-size: 6px;
		block-size: 6px;
		margin-inline-end: var(--space-2);
		border: solid currentColor;
		border-width: 0 2px 2px 0;
		transform: rotate(-45deg);
	}
	.before[open] summary::before {
		transform: rotate(45deg);
	}
	.before summary:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.choice {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.choice input {
		position: absolute;
		inset: 0;
		inline-size: 100%;
		block-size: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.choice:hover {
		background: var(--color-row-hover);
	}
	.choice[data-checked] {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	.choice:has(input:focus-visible) {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	/* A ring for a choice not made, a check for the one that is: the state is not colour alone. */
	.mark {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-sizing: border-box;
		inline-size: 14px;
		block-size: 14px;
		border: 1.5px solid currentColor;
		border-radius: 50%;
		opacity: 0.55;
	}
	.choice[data-checked] .mark {
		border-color: transparent;
		opacity: 1;
	}
	@media (pointer: coarse) {
		.choice {
			min-block-size: var(--size-tap);
		}
	}
	.effect,
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: var(--leading);
	}
	.hint.warn {
		color: var(--color-brass-ink);
		font-weight: 600;
	}
	.edit {
		display: grid;
		gap: var(--space-1);
	}
	.edit label {
		font-size: var(--text-sm);
		font-weight: 700;
	}
	textarea {
		inline-size: 100%;
		box-sizing: border-box;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg);
		color: var(--color-text);
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		line-height: var(--leading);
		resize: vertical;
	}
	textarea:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.starts {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.starts button {
		min-block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.starts button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.starts button {
			min-block-size: var(--size-tap);
		}
	}
</style>
