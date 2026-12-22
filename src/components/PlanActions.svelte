<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The selected task's actions on the phone's Plan tab (phase-4.md section 37, T33), right under its
	name (user, 2026-12-22: "below the task where my finger was"): details, one place up or down, one
	level out or in, delete. The same commands as the Gantt's row menu, planned by the dispatcher on
	the text now (ADR-0018), so each is one text patch and one undo step, with the dispatcher's own
	toast. OutlineTree keeps them under the finger while the task moves. A lazy chunk: it loads with
	the Plan tab.

	A move that has no place to go is `aria-disabled`, not `disabled`: the button keeps the focus
	when a task reaches the end of its group.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { rootsOf, stepTarget, type Step } from '../lib/gantt/reorder';
	import { stepTaskPlan } from '../lib/gantt/rows-plan';
	import type { AppState } from '../lib/state/app.svelte';
	import type { OutlineNode } from '../lib/state/outline';
	import { gestureStrings, strings } from '../lib/strings';
	import { GanttActor } from './gantt/actor.svelte';
	import Icon from './Icon.svelte';

	interface Props {
		app: AppState;
		node: OutlineNode;
		/** The buttons are in the tab order (their row is the tree's stop). */
		stop: boolean;
		/** The id of the Details button, which the row's name includes. */
		labelId: string;
		/** Opens the details of the selected task over the Plan tab. */
		ondetails: () => void;
	}
	let { app, node, stop, labelId, ondetails }: Props = $props();

	const R = gestureStrings.row;
	const actor = new GanttActor({
		get app() {
			return app;
		},
		shown: () =>
			app.inspector.view ?? { result: app.run?.lastGood?.result ?? null, analysis: null },
	});

	const tabindex = $derived(stop ? 0 : -1);
	const roots = $derived(
		rootsOf(
			app.outline.byKey,
			app.outline.tasks.map((n) => n.key),
		),
	);
	const STEPS: readonly { step: Step; label: string; path: readonly string[] }[] = [
		{ step: 'up', label: R.up, path: ['m5 12 7-7 7 7', 'M12 19V5'] },
		{ step: 'down', label: R.down, path: ['M12 5v14', 'm19 12-7 7-7-7'] },
		{ step: 'outdent', label: R.outdent, path: ['M3 19V5', 'm13 6-6 6 6 6', 'M7 12h14'] },
		{ step: 'indent', label: R.indent, path: ['M17 12H3', 'm11 18 6-6-6-6', 'M21 5v14'] },
	];
	const TRASH = [
		'M3 6h18',
		'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
		'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
	];
	const can = (step: Step): boolean =>
		stepTarget(app.outline.byKey, node.key, step, roots) !== null;

	async function remove(): Promise<void> {
		if (!node.id) return;
		const o = await actor.run({ type: 'delete', task: node.id });
		if (o.status !== 'applied') return;
		// The buttons go with the task: a keyboard goes on from the list's own tab stop.
		await tick();
		document
			.querySelector<HTMLElement>('#panel-plan [role="treeitem"][tabindex="0"]')
			?.focus({ preventScroll: true });
	}
</script>

{#if node.id}
	{@const id = node.id}
	<div
		class="bar"
		role="group"
		aria-label={strings.outline.actionsFor(node.name ?? node.localId)}
		data-testid="plan-actions"
	>
		<button type="button" {tabindex} id={labelId} class="details" onclick={ondetails}
			>{strings.outline.details}</button
		>
		<div class="moves">
			{#each STEPS as s (s.step)}
				{@const on = can(s.step)}
				<button
					type="button"
					{tabindex}
					class="icon"
					aria-label={s.label}
					aria-disabled={!on}
					title={s.label}
					onclick={() => on && void actor.runPlan(stepTaskPlan(id, s.step))}
				>
					<Icon paths={s.path} size={18} />
				</button>
			{/each}
		</div>
		<button
			type="button"
			{tabindex}
			class="icon delete"
			aria-label={R.delete}
			title={R.delete}
			onclick={() => void remove()}
		>
			<Icon paths={TRASH} size={18} />
		</button>
	</div>
{/if}

<style>
	.bar {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-3);
		padding: 0 var(--space-4) var(--space-3);
	}
	/* One frame for the four moves: their outlines would otherwise stand line to line. */
	.moves {
		display: flex;
		flex: 1 1 auto;
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	button {
		display: inline-grid;
		place-items: center;
		min-block-size: var(--size-tap);
		min-inline-size: 2.5rem;
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-text);
		font: inherit;
		cursor: pointer;
	}
	.moves button {
		flex: 1 1 0;
		min-inline-size: 2.25rem;
	}
	.details {
		flex: none;
		padding-inline: var(--space-4);
		border-color: var(--color-border-strong);
		background: var(--color-surface);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.delete {
		min-inline-size: var(--size-tap);
		border-color: var(--color-border-strong);
		color: var(--color-ruby-ink);
	}
	button[aria-disabled='true'] {
		color: var(--color-text-faint);
		opacity: 0.55;
		cursor: default;
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
