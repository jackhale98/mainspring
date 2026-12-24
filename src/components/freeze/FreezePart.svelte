<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The status date's place and the freeze (ADR-0029; phase-5.md release 10), for the card of the Work view
	and the Plan tab, and for the row of the plan's settings. A lazy chunk (load.ts).

	- `place`: a plan that is not frozen shows the date's own field (`field`) and "Freeze…"; a frozen one says
	  up to which day, with "Freeze again…" and "Unfreeze". In a frozen plan a new status date is a new
	  freeze, so there is no field and no "Follow today".
	- `label`: the words of the date's button.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { dayText } from '../../lib/state/freeze-flow.svelte';
	import { frozenDay, unfreeze } from '../../lib/state/freeze-host';
	import { freezeStrings as S } from '../../lib/strings-freeze';
	import { openFreeze } from './open-freeze';

	type Props = { app: AppState } & (
		{ kind: 'place'; field: Snippet } | { kind: 'label'; fallback: string }
	);
	let props: Props = $props();

	const day = $derived(frozenDay(props.app));
	const words = $derived(day === null ? null : day === '' ? S.frozenAt : S.frozen(dayText(day)));

	/** The card or sheet the button is in goes first: the freeze sheet stands alone. */
	function leave(from: HTMLElement): HTMLElement | null {
		const card = from.closest<HTMLElement>('[popover]');
		let back: HTMLElement | null = null;
		if (card) {
			back = document.querySelector<HTMLElement>(`[popovertarget="${CSS.escape(card.id)}"]`);
			card.hidePopover();
		} else if (from.closest('dialog')) {
			back = document.querySelector<HTMLElement>('[data-testid="settings-button"]');
			props.app.inspector.projectOpen = false;
		}
		return back;
	}
	function ask(e: MouseEvent & { currentTarget: HTMLButtonElement }): void {
		const button = e.currentTarget;
		void openFreeze(props.app, leave(button) ?? button);
	}
	function drop(e: MouseEvent & { currentTarget: HTMLButtonElement }): void {
		leave(e.currentTarget);
		void unfreeze(props.app);
	}
</script>

{#if props.kind === 'label'}
	{words ?? props.fallback}
{:else if words !== null}
	<div class="frozen" data-testid="frozen">
		<p>{words}</p>
		{#if !props.app.readOnly}
			<div class="actions">
				<button type="button" onclick={ask} data-testid="freeze">{S.again}</button>
				<button type="button" onclick={drop} data-testid="unfreeze">{S.unfreeze}</button>
			</div>
		{/if}
	</div>
{:else}
	{@render props.field()}
	{#if !props.app.readOnly}
		<div class="actions">
			<button type="button" onclick={ask} data-testid="freeze">{S.freeze}</button>
		</div>
	{/if}
{/if}

<style>
	.frozen {
		display: grid;
		gap: var(--space-3);
	}
	p {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	button:hover {
		background: var(--color-row-hover);
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
</style>
