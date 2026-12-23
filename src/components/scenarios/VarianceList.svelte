<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What moved between the shown scenario and its baseline (phase-5.md section 6, "Compare"): the plan's
	finish first, then every task whose start or end differs, in the plan's order, one line each. A line
	opens in place to both dates, and from there to the chart or to the details. In the side panel on a
	desktop, in a sheet on a tablet and a phone.
-->
<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { dates, movedBy, shift } from '../../lib/schedule/moved-text';
	import { finishMinutes } from '../../lib/schedule/finish';
	import { compareScenarios, type TaskDiff } from '../../lib/schedule/scenarios';
	import type { AppState } from '../../lib/state/app.svelte';
	import { scenariosStrings as S } from '../../lib/strings-scenarios';
	import Icon from '../Icon.svelte';

	/** `ongo`: the chart is asked for; a sheet that covers it closes. */
	let { app, ongo }: { app: AppState; ongo?: () => void } = $props();

	const STEP = 200;
	const s = $derived(app.scenarios);
	const result = $derived(app.run?.lastGood?.result ?? null);
	const project = $derived(result?.project ?? null);
	const cal = $derived(app.inspector.view?.model.calendar ?? null);
	const [shown, base] = $derived([s.nameOf(s.shown), s.nameOf(s.baseline)]);
	const list = $derived(
		result && s.shown && s.baseline ? compareScenarios(result, s.baseline, s.shown) : [],
	);
	const byId = $derived(new Map(result?.tasks.map((t) => [t.id, t])));
	let limit = $state(STEP);
	const open = new SvelteSet<string>();

	const finish = $derived.by(() => {
		if (!result || !project || !cal) return null;
		const [a, b] = [finishMinutes(result, s.baseline), finishMinutes(result, s.shown)];
		if (a === null || b === null) return null;
		const [from, to] = dates(project, cal, a, b, true);
		return { by: shift(a, b) ?? S.same, on: from === to ? to : S.change(from, to) };
	});
	const groupOf = (id: string): string => {
		const parent = byId.get(id)?.parent;
		return parent ? (byId.get(parent)?.name ?? '') : '';
	};
	const ends = (d: TaskDiff, end: boolean): string => {
		if (!project || !cal) return '';
		const [a, b] = end ? [d.a.end, d.b.end] : [d.a.start, d.b.start];
		const [from, to] = dates(project, cal, a, b, end);
		return from === to ? to : S.change(from, to);
	};

	async function chart(id: string): Promise<void> {
		await app.showInGantt(id, null);
		ongo?.();
	}
	async function details(id: string): Promise<void> {
		await chart(id);
		s.open = false;
		app.inspector.focus();
	}
</script>

<div class="moved" data-testid="moved-list">
	{#if !result || !cal}
		<p role="status">{S.waiting}</p>
	{:else if s.baseline === null}
		<p>{S.atBaseline}</p>
	{:else}
		<p class="of">{S.listOf(shown, base)}</p>
		{#if finish}
			<p class="finish">
				<span>{S.finish} {finish.by}</span>
				<span class="of">{finish.on}</span>
			</p>
		{/if}
		{#if list.length === 0}
			<p>{S.none}</p>
		{:else}
			<ul>
				{#each list.slice(0, limit) as d (d.task)}
					{@const t = byId.get(d.task)}
					{@const group = groupOf(d.task)}
					<li data-task={d.task}>
						<button
							type="button"
							class="row"
							aria-expanded={open.has(d.task)}
							onclick={() => (open.has(d.task) ? open.delete(d.task) : open.add(d.task))}
						>
							<span class="name"
								>{t?.name ?? d.task}{#if group}<span class="group">{group}</span>{/if}</span
							>
							<span class="by">{movedBy(d, base, shown)}</span>
							<span class="chevron"><Icon name="chevronDown" size={14} /></span>
						</button>
						{#if open.has(d.task)}
							<div class="more">
								<dl>
									{#if t?.milestone && d.a.start === d.a.end && d.b.start === d.b.end}
										<dt>{S.on}</dt>
										<dd>{ends(d, false)}</dd>
									{:else}
										<dt>{S.start}</dt>
										<dd>{ends(d, false)}</dd>
										<dt>{S.end}</dt>
										<dd>{ends(d, true)}</dd>
									{/if}
								</dl>
								<div class="acts">
									<button type="button" class="act" onclick={() => void chart(d.task)}
										>{S.chart}</button
									>
									<button type="button" class="act" onclick={() => void details(d.task)}
										>{S.details}</button
									>
								</div>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
			{#if list.length > limit}
				<button type="button" class="act" onclick={() => (limit += STEP)}
					>{S.more(Math.min(STEP, list.length - limit))}</button
				>
			{/if}
		{/if}
	{/if}
</div>

<style>
	.moved {
		display: grid;
		gap: var(--space-3);
		font-size: var(--text-sm);
	}
	p,
	ul,
	dl,
	dd {
		margin: 0;
	}
	.of,
	.group,
	dt {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.finish {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: var(--space-3);
		font-weight: 600;
	}
	ul {
		padding: 0;
		list-style: none;
	}
	li {
		border-block-start: 1px solid var(--color-border);
	}
	li:last-child {
		border-block-end: 1px solid var(--color-border);
	}
	button {
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: center;
		gap: var(--space-3);
		inline-size: 100%;
		min-block-size: var(--size-tap);
		padding: var(--space-2);
		border-radius: var(--radius-md);
		border: 0;
		background: none;
		text-align: start;
	}
	.name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.group {
		display: block;
		font-weight: 400;
	}
	.by {
		max-inline-size: 9rem;
		text-align: end;
	}
	.chevron {
		color: var(--color-text-muted);
	}
	.row[aria-expanded='true'] .chevron {
		rotate: 180deg;
	}
	.more {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-2) var(--space-4);
	}
	dl {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		align-items: baseline;
		gap: var(--space-1) var(--space-4);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}
	.act {
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		text-align: center;
	}
	.act:hover,
	.row:hover {
		background: var(--color-row-hover);
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.act {
			min-block-size: var(--size-tap);
		}
	}
</style>
