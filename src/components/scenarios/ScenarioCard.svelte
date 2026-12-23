<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What the scenario button opens (ScenarioChip.svelte): every scenario and the day it finishes, "Compare
	with" (ADR-0026 #7), the way to the list of what moved, and to the plan's baselines and scenarios.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { finishMinutes, finishOf, formatFinish, showing } from '../../lib/schedule/finish';
	import { shift } from '../../lib/schedule/shift';
	import { compareWith } from '../../lib/schedule/compare';
	import { baselineOf } from '../../lib/schedule/scenarios';
	import { chipStrings as C } from '../../lib/strings';
	import { scenariosStrings as S } from '../../lib/strings-scenarios';
	import Select from '../ui/Select.svelte';

	let { app, close }: { app: AppState; close: () => void } = $props();
	const id = $props.id();
	const s = $derived(app.scenarios);
	const result = $derived(app.run?.lastGood?.result ?? null);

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
	const many = $derived(s.list.length > 1);
	const to = $derived(s.reference);
	const moved = $derived(result && s.shown && to ? compareWith(result, to, s.shown).length : 0);
	const others = $derived(s.list.filter((x) => x.id !== s.shown));

	function manage(row: 'set-baseline' | 'set-scenarios'): void {
		close();
		s.manage(row);
	}
</script>

{#if many}<div class="list" role="radiogroup" aria-label={C.title}>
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
	</div>{/if}
<div class="compare">
	{#if many}<label class="key" for="compare-{id}">{C.compare}</label>{/if}
	<Select
		id="compare-{id}"
		aria-label={many ? undefined : C.compare}
		data-testid="compare-with"
		value={to ? `${to.kind}:${to.id}` : 'none'}
		onchange={(v) => s.compare(v)}
	>
		<option value="none" selected={!to}>{S.nobody}</option>
		{#if s.baselines.length > 0}
			<optgroup label={S.baselines}>
				{#each s.baselines as b (b.id)}
					<option value="baseline:{b.id}" selected={to?.kind === 'baseline' && to.id === b.id}
						>{b.name}</option
					>
				{/each}
			</optgroup>
		{/if}
		{#if others.length > 0}
			<optgroup label={S.scenarios}>
				{#each others as x (x.id)}
					<option value="scenario:{x.id}" selected={to?.kind === 'scenario' && to.id === x.id}
						>{x.name}</option
					>
				{/each}
			</optgroup>
		{/if}
	</Select>
</div>
{#if to}
	<button
		type="button"
		class="moved"
		data-testid="scenario-moved"
		onclick={() => {
			close();
			s.open = true;
		}}>{S.variance(moved)}</button
	>
{/if}
<div class="ways">
	<button type="button" onclick={() => manage('set-baseline')}>{S.manage.baseline}</button>
	<button type="button" onclick={() => manage('set-scenarios')}>{S.manage.scenarios}</button>
</div>

<style>
	button {
		font: inherit;
		color: var(--color-text);
		cursor: pointer;
	}
	.moved:hover {
		background: var(--color-row-hover);
	}
	button:focus-visible,
	label:has(input:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.compare {
		display: grid;
		gap: var(--space-1);
	}
	.list + .compare {
		margin-block-start: var(--space-3);
		padding-block-start: var(--space-3);
		border-block-start: 1px solid var(--color-border);
	}
	.compare .key {
		min-block-size: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.ways {
		display: flex;
		justify-content: space-between;
		gap: var(--space-3);
		margin-block-start: var(--space-2);
	}
	.ways button {
		min-block-size: var(--size-tap);
		padding-inline: var(--space-2);
		border: 0;
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.ways button:hover {
		background: var(--color-row-hover);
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
