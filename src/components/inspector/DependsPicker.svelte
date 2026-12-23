<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The dependency picker (polish item 11): the searchable list of tasks that opens under "Waits for"
	or "Followed by" in a task's details. A lazy chunk, fetched when an Add button is first pressed
	(DependencyList.svelte), with its copy in strings-depends.ts. An ARIA combobox: the search box
	keeps the focus; Up and Down move the active option (`aria-activedescendant`) over the enabled
	ones and wrap, Enter chooses it, Escape closes and gives the focus back to the Add button.
	Typing narrows the list by name, id or outline path (depends-picker.ts has the rules, the
	candidates and the contract for the Health panel). A task that can only be refused (its container,
	a task inside it, one already linked, one declared by a macro) is listed but disabled, with its
	reason, instead of hidden. A press on a row chooses it: the picker sends the `link` action to
	`act`, which goes through the edit dispatcher (one undo step, the toast, the refusals); the
	picker closes when the link was written, and stays open, saying so, when it was refused. It
	changes nothing itself. Rows are 44 px under a coarse pointer (`--size-row`).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import {
		dependsCandidates,
		filterCandidates,
		linkAction,
		firstEnabled,
		stepOption,
		type Candidate,
		type PickRole,
		type Unavailable,
	} from '../../lib/inspector/depends-picker';
	import type { GanttAction } from '../../lib/gantt/intents';
	import type { Outline } from '../../lib/state/outline';
	import { dependsPickerStrings as S } from '../../lib/strings-depends';
	import type { TaskId } from '../../lib/tjp/index';

	interface Props {
		id: string;
		open: boolean;
		role: PickRole;
		task: TaskId;
		outline: Outline;
		/** The tasks already linked in this role (they are listed, disabled). */
		linked: ReadonlySet<TaskId>;
		/** Sends the `link` action through the dispatcher; resolves the outcome's status. */
		act: (action: GanttAction) => Promise<string>;
		/**
		 * The reasons only the text gives (depends-blocks.ts `dependsBlocks`), read when the list
		 * opens. The owner supplies it: the edit API's modules are in the first load, and a lazy
		 * chunk that imported them itself would split them into a chunk of their own.
		 */
		blocks: () => ((other: TaskId) => Unavailable | null) | undefined;
		/** Escape, or the link written (`refocus`: the Add button takes the focus back). */
		onclose: (refocus: boolean) => void;
	}
	let { id, open, role, task, outline, linked, act, blocks, onclose }: Props = $props();

	/** A long plan lists this many at once; typing narrows the rest. */
	const LIMIT = 100;

	let query = $state('');
	let active = $state(-1);
	/** What the last choice came to, when it did not close the list. */
	let outcome = $state<'refused' | 'noop' | null>(null);
	let busy = false;
	let input: HTMLInputElement | undefined = $state();
	let list: HTMLUListElement | undefined = $state();
	let root: HTMLDivElement | undefined = $state();

	const all = $derived.by(() => {
		if (!open) return [];
		return dependsCandidates(outline, task, linked, blocks());
	});
	const matches = $derived(filterCandidates(all, query));
	const shown = $derived(matches.slice(0, LIMIT));
	/** The active option: the one the arrows chose (a disabled one too, to read its reason), else the first that can be chosen. */
	const current = $derived(active >= 0 && shown[active] ? active : firstEnabled(shown));
	/** Some tasks match, and none of them can be chosen. */
	const noneChoosable = $derived(matches.length > 0 && firstEnabled(matches) < 0);
	const optionId = (c: Candidate): string => `${id}-opt-${c.id}`;

	$effect(() => {
		if (!open) return;
		query = '';
		active = -1;
		outcome = null;
		// A finger opens the keyboard with the focus, which would cover the list: it takes the
		// focus on the first tap on the box instead (a mouse and a keyboard take it at once).
		if (globalThis.matchMedia?.('(pointer: coarse)').matches !== true)
			void tick().then(() => input?.focus());
	});
	// In a sheet the picker is the point of the sheet while it is open: it goes to the top of the
	// sheet's content, where the list can use the rest of it. The owner gives the sheet its full
	// height as the picker opens, and the list fills in after the chunk, so the content's size
	// changes while it settles, and WebKit scrolls a focused field into view on its own, late on a
	// busy phone. No fixed time window covers all of that, so the picker is held at the top by
	// events: any change of size of the content or the picker, and any scroll the person did not
	// make, puts it back. The hold ends when the person scrolls the content themselves (a wheel, a
	// press outside the picker, a finger dragged outside the list; a tap on the search box or a row
	// is not one) or the picker closes.
	$effect(() => {
		const el = root;
		if (!open || !el) return;
		const content = el.closest('dialog.sheet')?.querySelector<HTMLElement>('.content');
		if (!content) return;
		let frame = 0;
		const align = (): void => {
			frame = 0;
			const off = el.getBoundingClientRect().top - content.getBoundingClientRect().top;
			if (Math.abs(off) > 1) content.scrollTop += off;
		};
		const soon = (): void => {
			if (frame === 0) frame = requestAnimationFrame(align);
		};
		const sizes = new ResizeObserver(soon);
		const release = (): void => {
			sizes.disconnect();
			cancelAnimationFrame(frame);
			frame = 0;
			content.removeEventListener('scroll', soon);
			content.removeEventListener('pointerdown', pressed);
			content.removeEventListener('wheel', release);
			content.removeEventListener('touchmove', dragged);
		};
		// A finger that drags anywhere but the list (which scrolls itself) scrolls the content.
		const dragged = (e: TouchEvent): void => {
			if (!(e.target instanceof Node) || !list?.contains(e.target)) release();
		};
		const pressed = (e: PointerEvent): void => {
			if (!(e.target instanceof Node) || !el.contains(e.target)) release();
		};
		sizes.observe(content);
		sizes.observe(el);
		content.addEventListener('scroll', soon, { passive: true });
		content.addEventListener('pointerdown', pressed);
		content.addEventListener('wheel', release, { passive: true });
		content.addEventListener('touchmove', dragged, { passive: true });
		align();
		return release;
	});
	$effect(() => {
		// Keep the active option in view as the arrows move.
		if (current >= 0) list?.children[current]?.scrollIntoView({ block: 'nearest' });
	});

	async function choose(c: Candidate): Promise<void> {
		if (c.disabled !== null || busy) return;
		busy = true;
		try {
			const status = await act(linkAction(role, task, c.id));
			if (status === 'applied') onclose(true);
			else outcome = status === 'noop' ? 'noop' : 'refused';
		} finally {
			busy = false;
		}
	}
	function onkeydown(e: KeyboardEvent): void {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			active = stepOption(shown, current, e.key === 'ArrowDown' ? 1 : -1);
		} else if (e.key === 'Enter') {
			const c = shown[current];
			if (c) void choose(c);
		} else if (e.key === 'Escape') {
			// The details close on Escape too (a drawer): this one is the picker's.
			e.stopPropagation();
			onclose(true);
		} else return;
		e.preventDefault();
	}
	function onfocusout(e: FocusEvent): void {
		const to = e.relatedTarget;
		// Focus moving to another control closes the list; a press on a row (no focus move) does not,
		// and neither does one on an Add button, which closes it itself.
		if (!(to instanceof Element) || (e.currentTarget as Node).contains(to)) return;
		if (to.closest('[data-depends-add]') === null) onclose(false);
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="picker"
		{id}
		data-testid="depends-picker"
		data-role={role}
		{onfocusout}
		bind:this={root}
	>
		<input
			bind:this={input}
			bind:value={query}
			type="text"
			role="combobox"
			autocomplete="off"
			spellcheck="false"
			aria-expanded="true"
			aria-controls="{id}-list"
			aria-autocomplete="list"
			aria-activedescendant={shown[current] ? optionId(shown[current]) : undefined}
			aria-describedby="{id}-status"
			aria-label={S.searchLabel[role]}
			placeholder={S.searchPlaceholder}
			oninput={() => {
				active = -1;
				outcome = null;
			}}
			{onkeydown}
		/>
		<ul id="{id}-list" role="listbox" aria-label={S.listLabel} bind:this={list}>
			{#each shown as c, i (c.id)}
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<li
					id={optionId(c)}
					role="option"
					aria-selected={i === current}
					aria-disabled={c.disabled !== null ? 'true' : undefined}
					class:active={i === current}
					class:off={c.disabled !== null}
					data-task={c.id}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => void choose(c)}
				>
					<span class="line">
						<span class="name">{c.name}</span>
						<code class="id">{c.id}</code>
					</span>
					{#if c.path !== '' || c.disabled !== null}
						<span class="sub">
							{#if c.path !== ''}<span class="path">{c.path}</span>{/if}
							{#if c.disabled !== null}<span class="why">{S.reason[c.disabled]}</span>{/if}
						</span>
					{/if}
				</li>
			{/each}
		</ul>
		<p class="status" id="{id}-status" role="status">
			{#if outcome === 'refused'}{S.refused}{:else if outcome === 'noop'}{S.alreadyLinked}{:else if matches.length === 0}{S.noMatch(
					query.trim(),
				)}{:else if noneChoosable}{S.noneChoosable(matches.length)}{:else}{S.count(
					shown.length,
					matches.length,
				)}{/if}
		</p>
	</div>
{/if}

<style>
	.picker {
		display: grid;
		gap: var(--space-2);
		/* The names of tasks need the panel's width, also when the Add button stands in its second column. */
		margin-inline-start: var(--picker-pull, 0px);
		padding: var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	input {
		box-sizing: border-box;
		inline-size: 100%;
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-sunken);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
	}
	input:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	[role='listbox'] {
		display: grid;
		/* As tall as their text: with a least height of their own, rows shrink to it in a list that is full. */
		grid-auto-rows: max-content;
		gap: var(--space-1);
		max-block-size: min(16rem, 40vh);
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	/*
	   A finger gets a list that fills the sheet (the sheet is full height while the picker is open):
	   the viewport less the top bar, the sheet's grabber and header, the search box and the status
	   line, and never less than a few rows. The search box stays above it; the list scrolls.
	*/
	@media (pointer: coarse) {
		[role='listbox'] {
			max-block-size: max(14rem, calc(100dvh - 19rem));
			/* A phone's top bar has two rows, and the full sheet stops below it. */
			@media (max-width: 599px) {
				max-block-size: max(14rem, calc(100dvh - 14.8125rem - var(--size-topbar)));
			}
		}
	}
	[role='option'] {
		display: grid;
		align-content: center;
		gap: 3px;
		min-block-size: var(--size-row);
		padding: 6px var(--space-2);
		line-height: 1.3;
		border-radius: var(--radius-sm);
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	[role='option'].active {
		background: var(--color-row-hover);
		box-shadow: inset 3px 0 0 var(--color-accent);
	}
	[role='option'].off {
		cursor: default;
	}
	.line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	.name {
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.off .name {
		color: var(--color-text-muted);
	}
	.id {
		margin-inline-start: auto;
		color: var(--color-text-muted);
		font-family: var(--font-mono, monospace);
		font-size: var(--text-xs);
		overflow-wrap: anywhere;
		text-align: end;
	}
	.sub {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-2);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.why {
		font-style: italic;
	}
	.status {
		margin: 0;
		padding-inline: var(--space-1);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
</style>
