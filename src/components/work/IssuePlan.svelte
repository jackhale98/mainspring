<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	An issue and the plan (phase-5.md, release 3): the tasks linked to it, each a way to its details, with a
	sentence when the two disagree; or "Add to plan", which opens its form right here. An issue that is in the
	plan is not offered again. It needs no connection: the plan's text is on this device.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { readField } from '../../lib/inspector/field';
	import { shownScenario } from '../../lib/schedule/finish';
	import { scenarioChain } from '../../lib/schedule/scenarios';
	import type { Issue } from '../../lib/issues/types';
	import type { AppState } from '../../lib/state/app.svelte';
	import { issueStrings } from '../../lib/strings-issues';
	import type { TaskId } from '../../lib/tjp/index';
	import Icon from '../Icon.svelte';
	import type { AddForms } from './add-form.svelte';
	import AddToPlan from './AddToPlan.svelte';

	interface Props {
		app: AppState;
		issue: Issue;
		/** The plan's preference key. */
		plan: string;
		/** The tasks linked to it. */
		tasks: readonly TaskId[];
		/** The open forms. */
		forms: AddForms;
		/** Opens the selected task's details; undefined while they are on screen beside the view. */
		ondetails: (() => void) | undefined;
	}
	let { app, issue, plan, tasks, forms, ondetails }: Props = $props();
	const S = issueStrings.plan;
	const uid = $props.id();

	const shown = $derived(app.run?.lastGood?.result ?? null);
	const chain = $derived(scenarioChain(shown?.project ?? null, shown && shownScenario(shown)));
	const linked = $derived(
		tasks.flatMap((id) => {
			const index = app.index;
			const t = index?.tasks.get(id);
			if (!index || !t) return [];
			const field =
				t.children.length > 0 ? null : readField(index, t, 'complete', false, null, chain);
			const n =
				field?.kind === 'own' || field?.kind === 'inherited'
					? Number(field.text)
					: field?.kind === 'unset'
						? 0
						: NaN;
			const path: string[] = [];
			for (let p = t.parent; p !== null; p = index.tasks.get(p)?.parent ?? null) {
				path.unshift(index.tasks.get(p)?.name ?? p);
			}
			return [
				{ id, name: t.name ?? id, path: path.join(' › '), percent: Number.isFinite(n) ? n : null },
			];
		}),
	);
	const differs = $derived.by(() => {
		const at = linked.map((t) => t.percent).filter((p) => p !== null);
		if (at.length === 0) return null;
		const least = Math.min(...at);
		if (issue.status === 'done') return least < 100 ? S.closed(issue.ref.number, least) : null;
		return least >= 100 ? S.stillOpen(issue.ref.number) : null;
	});

	const form = $derived(forms.get(plan, issue));

	let root: HTMLDivElement | undefined = $state();
	async function focus(): Promise<void> {
		await tick();
		root?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
	}
	function close(): void {
		forms.close(plan, issue);
		void focus();
	}
	// The form goes when the link is there, and the focus goes to the link.
	$effect(() => {
		const added = form?.added ?? null;
		if (added !== null && (app.index?.version ?? 0) >= added) close();
	});
	function details(task: TaskId): void {
		app.selectTask(`task:${task}`);
		ondetails?.();
	}
</script>

{#if linked.length > 0 || (app.index && !app.readOnly)}
	<div class="plan" bind:this={root}>
		{#if linked.length > 0}
			<h3 id="{uid}-in">{S.linked}</h3>
			<ul aria-labelledby="{uid}-in">
				{#each linked as t (t.id)}
					<li>
						<button type="button" class="task" onclick={() => details(t.id)}>
							<span class="sr-only">{S.open(t.name)}</span>
							<span class="name" aria-hidden="true">{t.name}</span>
							{#if t.path}<span class="path">{t.path}</span>{/if}
							{#if t.percent}<span class="percent">{S.done(t.percent)}</span>{/if}
							<span class="go"><Icon name="chevronDown" size={16} /></span>
						</button>
					</li>
				{/each}
			</ul>
			{#if differs}<p>{differs}</p>{/if}
		{:else if form && app.index}
			{#key form}
				<AddToPlan {app} index={app.index} {issue} {plan} {form} {close} />
			{/key}
		{:else}
			<button
				type="button"
				class="add"
				onclick={() => app.index && forms.open(app.index, plan, issue)}
				><Icon name="plus" size={18} />{S.add}</button
			>
		{/if}
	</div>
{/if}

<style>
	.plan {
		display: grid;
		gap: var(--space-2);
	}
	h3,
	p {
		margin: 0;
		font-size: var(--text-sm);
	}
	h3 {
		font-weight: 600;
	}
	p {
		color: var(--color-text-muted);
	}
	ul {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	button {
		min-block-size: var(--size-control);
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.add {
		display: inline-flex;
		align-items: center;
		justify-self: start;
		gap: var(--space-2);
		padding: 0;
		border: 0;
		background: none;
	}
	.task {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		inline-size: 100%;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		text-align: start;
	}
	.task:hover {
		background: var(--color-row-hover);
	}
	.name {
		overflow: hidden;
		flex: 0 1 auto;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.path {
		overflow: hidden;
		flex: 0 100 auto;
		min-inline-size: 2rem;
		color: var(--color-text-muted);
		font-weight: 400;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.percent {
		color: var(--color-text-muted);
		font-variant-numeric: tabular-nums;
		font-weight: 400;
	}
	.go {
		display: grid;
		margin-inline-start: auto;
		color: var(--color-text-muted);
		rotate: -90deg;
	}
	:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-sm);
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
</style>
