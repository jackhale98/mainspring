<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The scenario on screen, beside the plan's name (phase-5.md sections 5.5 and 12), only for a plan with
	more than one: every view shows it and edits are made in it, so it is always in sight. It opens a card
	with every scenario and the day it finishes, and the way to the list of what moved.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { finishMinutes, finishOf, formatFinish, showing } from '../../lib/schedule/finish';
	import { shift } from '../../lib/schedule/moved-text';
	import { baselineOf, compareScenarios } from '../../lib/schedule/scenarios';
	import { scenariosStrings as S } from '../../lib/strings-scenarios';
	import Icon from '../Icon.svelte';
	import Popover from '../ui/Popover.svelte';

	/** `title`: in a phone's title row, as high as the switch beside the plan's name. */
	let { app, title = false }: { app: AppState; title?: boolean } = $props();
	const id = $props.id();
	const s = $derived(app.scenarios);
	const result = $derived(app.run?.lastGood?.result ?? null);
	let open = $state(false);

	const rows = $derived(
		s.list.map((x) => {
			const finish = result && finishOf(showing(result, x.id));
			const from = result && baselineOf(result, x.id);
			const [a, b] = result
				? [from && finishMinutes(result, from), finishMinutes(result, x.id)]
				: [];
			const by = typeof a === 'number' && typeof b === 'number' ? shift(a, b) : null;
			return {
				id: x.id,
				name: x.name,
				finish: finish
					? S.finishes(formatFinish(finish, undefined, { dateStyle: 'medium' }))
					: S.noFinish,
				by,
			};
		}),
	);
	const moved = $derived(
		result && s.shown && s.baseline ? compareScenarios(result, s.baseline, s.shown).length : 0,
	);
</script>

<button
	type="button"
	class="chip"
	class:title
	data-testid="scenario-chip"
	aria-label={S.chip(s.nameOf(s.shown))}
	aria-haspopup="dialog"
	aria-expanded={open}
	popovertarget="scenario-{id}"
>
	<span class="box">
		<span class="name">{s.nameOf(s.shown)}</span>
		<Icon name="chevronDown" size={13} />
	</span>
</button>
<Popover
	id="scenario-{id}"
	title={S.title}
	dialog
	testid="scenario-card"
	placement="anchor"
	width="20rem"
	bind:open
>
	<div class="list" role="radiogroup" aria-label={S.title}>
		{#each rows as r (r.id)}
			<label>
				<input
					type="radio"
					name="{id}-scenario"
					value={r.id}
					checked={r.id === s.shown}
					onchange={() => s.choose(r.id)}
				/>
				<span>
					<strong>{r.name}</strong>
					<span class="facts">{r.finish}{r.by ? ` (${r.by})` : ''}</span>
				</span>
			</label>
		{/each}
	</div>
	{#if s.baseline !== null}
		<button
			type="button"
			class="moved"
			data-testid="scenario-moved"
			onclick={() => {
				open = false;
				s.open = true;
			}}>{S.variance(moved)}</button
		>
	{/if}
</Popover>

<style>
	button {
		font: inherit;
		color: var(--color-text);
		cursor: pointer;
	}
	.chip {
		display: inline-flex;
		flex: none;
		align-items: center;
		max-inline-size: min(12rem, 40%);
		min-block-size: var(--size-control);
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.box {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-inline-size: 0;
		block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	/* The row's whole height to press, as the switch and the Health button. */
	.chip.title {
		min-block-size: var(--size-tap);
		padding-block-start: 8px;
		font-size: var(--text-xs);
	}
	.title .box {
		block-size: 28px;
		padding-inline: 8px;
		border-radius: var(--radius-sm);
	}
	.chip .name {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chip :global(.icon) {
		flex: none;
		color: var(--color-text-muted);
	}
	.chip:hover .box,
	.moved:hover {
		background: var(--color-row-hover);
	}
	button:focus-visible,
	label:has(input:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.list {
		display: grid;
		gap: var(--space-1);
	}
	label {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-tap);
		border-radius: var(--radius-md);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	label > span,
	.facts {
		display: block;
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.facts {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	input {
		flex: none;
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.moved {
		inline-size: 100%;
		min-block-size: var(--size-tap);
		margin-block-start: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		font-size: var(--text-sm);
		font-weight: 600;
		text-align: center;
	}
</style>
