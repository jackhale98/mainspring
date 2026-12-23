<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What opens right under a tapped name in the phone's Team list (phase-5.md release 5c), as a task's
	actions do on the Plan tab (PlanActions.svelte): this week's hours, the tasks and the next leave,
	then Details, Workload, Move and Delete. Move offers the details' Group and Move up and down.
	Details and Workload also serve a read-only tab; Move and Delete are off there.
-->
<script lang="ts">
	import { hoursText } from '../../lib/resources/rows';
	import { bookedTasks } from '../../lib/resources/person';
	import { dayText, nextLeave, statusOf } from '../../lib/resources/upcoming';
	import type { Week } from '../../lib/resources/week-load';
	import type { AppState } from '../../lib/state/app.svelte';
	import type { OutlineNode } from '../../lib/state/outline';
	import { detailStrings as D } from '../../lib/strings-details';
	import { resourceStrings as R } from '../../lib/strings-resources';
	import Facts from '../inspector/Facts.svelte';
	import ResourceMove from '../inspector/ResourceMove.svelte';

	interface Props {
		app: AppState;
		node: OutlineNode;
		/** Their week of the status date, or the plan's first; undefined until it is worked out, or without one. */
		week: Week | undefined;
		/** Removes them: the table's Delete, with its Undo. */
		onremove: () => void;
	}
	let { app, node, week, onremove }: Props = $props();

	const id = $derived(node.id ?? '');
	const result = $derived(app.run?.lastGood?.result ?? null);
	const project = $derived(result?.project ?? null);
	const leave = $derived(result ? nextLeave(result, id) : null);
	const number = (minutes: number): number => Math.round((minutes / 60) * 100) / 100;
	const status = $derived(project ? statusOf(project) : null);
	const facts = $derived([
		{
			label:
				project && status?.where === 'before'
					? R.team.weekOf(dayText(project, 0))
					: R.team.thisWeek,
			value: week ? R.team.hoursOf(number(week.booked), hoursText(week.available)) : R.table.none,
		},
		{ label: D.bookedTasks, value: String(bookedTasks(result, id).length) },
		{
			label: R.details.nextLeave,
			value: project && leave !== null ? dayText(project, leave) : R.details.none,
		},
	]);
	let moving = $state(false);

	/** The details in the sheet, at full height; a keyboard goes into them. */
	function details(e: MouseEvent): void {
		app.inspector.detent = 'full';
		if (e.detail === 0) app.inspector.focus();
		else app.inspector.show();
	}
	/** The heatmap at their week of the status date, or the plan's last. */
	function workload(): void {
		app.inspector.hide();
		app.openInWorkload(
			id,
			status?.where === 'after' ? Math.max(0, status.at - 1) : (status?.at ?? 0),
		);
	}
</script>

<div class="panel" role="group" aria-label={R.team.actionsFor(node.name ?? node.localId)}>
	<Facts testid="team-facts" {facts} />
	<div class="actions">
		<button type="button" onclick={details}>{R.team.details}</button>
		<button type="button" onclick={workload}>{R.team.workload}</button>
		<button
			type="button"
			aria-expanded={moving}
			disabled={app.readOnly}
			onclick={() => (moving = !moving)}>{R.team.move}</button
		>
		<button type="button" class="delete" disabled={app.readOnly} onclick={onremove}
			>{R.team.delete}</button
		>
	</div>
	{#if moving}
		<div class="to" data-beside="sheet">
			<ResourceMove
				{app}
				{id}
				group={app.index?.resources.get(id)?.parent ?? ''}
				locked={app.readOnly || node.textOnly !== null}
			/>
		</div>
	{/if}
</div>

<style>
	.panel {
		display: grid;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-3) var(--space-2);
		cursor: auto;
	}
	.panel > :global(dl) {
		background: var(--color-surface);
	}
	.actions {
		display: flex;
		justify-content: space-between;
		gap: var(--space-3);
		padding-inline: var(--space-1);
	}
	.actions button {
		min-inline-size: var(--size-tap);
		min-block-size: var(--size-tap);
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.actions button.delete {
		color: var(--color-ruby-ink);
	}
	.actions button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.actions button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.to {
		padding-block-start: var(--space-2);
		border-block-start: 1px solid var(--color-border);
	}
</style>
