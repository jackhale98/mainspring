<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A person's group and their place in it: the Group select (the same move as dragging the row in the
	table, `planGroupSelect`, refused as `not-a-group` for a person that tasks are allocated to) and
	Move up and Move down (the table's Alt+Shift+Up and Down, planned on the text now), off where there
	is no sibling on that side. With Delete they are the table's row actions without a drag or a key
	(WCAG 2.5.7). Shown in a person's details and under Move in the phone's Team list.
-->
<script lang="ts">
	import { runIntent, runPlan } from '../../lib/calendar/run';
	import { rootsOf, stepTarget } from '../../lib/gantt/reorder';
	import { stepResourcePlan } from '../../lib/resources/plans';
	import { groupChoices, planGroupSelect } from '../../lib/resources/regroup';
	import { treeOf } from '../../lib/resources/rows';
	import type { AppState } from '../../lib/state/app.svelte';
	import { gestureStrings } from '../../lib/strings';
	import { resourceStrings as R } from '../../lib/strings-resources';
	import Select from '../ui/Select.svelte';
	import Field from './Field.svelte';

	interface Props {
		app: AppState;
		id: string;
		/** The id of their group, or ''. */
		group: string;
		/** Nothing here can be changed: a macro declares them, or this tab only reads. */
		locked: boolean;
	}
	let { app, id, group, locked }: Props = $props();

	const index = $derived(app.index);
	const groups = $derived([
		{ value: '', label: R.details.groupNone },
		...(index ? groupChoices(index, id) : []).map((g) => ({
			value: g.id,
			label: `${'– '.repeat(g.level)}${g.name}`,
		})),
	]);
	const confirm = (m: string): boolean => globalThis.confirm(m);
	const regroup = async (to: string): Promise<boolean> => {
		const edits = app.edits;
		const ix = app.index;
		if (!edits || !ix) return false;
		const plan = planGroupSelect(ix, id, to === '' ? null : to);
		if (plan.status === 'not-possible') {
			edits.refuse(plan.message, plan.at, ix.version);
			return false;
		}
		const o = await runIntent(edits, plan.intent, plan.label, confirm);
		return o.status === 'applied';
	};

	// Where a step up or down has a place on the tree shown.
	const can = $derived.by(() => {
		const nodes = app.outline.resources;
		const tree = treeOf(nodes);
		const roots = rootsOf(
			tree,
			nodes.map((n) => n.key),
		);
		const key = `resource:${id}`;
		return {
			up: stepTarget(tree, key, 'up', roots) !== null,
			down: stepTarget(tree, key, 'down', roots) !== null,
		};
	});
	const move = async (step: 'up' | 'down'): Promise<void> => {
		if (app.edits) await runPlan(app.edits, stepResourcePlan(id, step), confirm);
	};
</script>

<div class="move">
	<Field label={R.details.field.group}>
		{#snippet children({ id, disabled, describedby })}
			<Select
				{id}
				value={group}
				options={groups}
				disabled={disabled || locked}
				aria-describedby={describedby}
				onchange={regroup}
			/>
		{/snippet}
	</Field>
	<div class="order" role="group" aria-label={R.details.order}>
		<button
			type="button"
			data-testid="person-up"
			disabled={locked || !can.up}
			onclick={() => move('up')}>{gestureStrings.row.up}</button
		>
		<button
			type="button"
			data-testid="person-down"
			disabled={locked || !can.down}
			onclick={() => move('down')}>{gestureStrings.row.down}</button
		>
	</div>
</div>

<style>
	/* Two words under the group's list, quieter than the fields. */
	.order {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4);
	}
	:global([data-beside]) .order {
		padding-inline-start: calc(var(--beside) + var(--space-3));
	}
	button {
		min-block-size: var(--size-control);
		padding-inline: 2px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	button:disabled {
		color: var(--color-text-muted);
		opacity: 0.55;
		cursor: default;
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
