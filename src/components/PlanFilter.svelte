<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The filter by person and flag on the phone's Plan tab (phase-4.md 41, T31): the Gantt's own control and
	panel (gantt/FilterControl.svelte) over the same state (`app.ganttFilter`), so one filter holds in both
	views. `view` is what the list shows: the matching tasks with the groups they are in, or null for
	the whole tree. A lazy chunk with the Plan tab, which has the filter's code with it.
-->
<script lang="ts">
	import {
		applyFilter,
		flagChoices,
		taskFlags,
		tasksOfPerson,
		type FilterView,
	} from '../lib/gantt/filter';
	import { resourceOrder } from '../lib/gantt/resource-order';
	import { assignable } from '../lib/inspector/task';
	import type { AppState } from '../lib/state/app.svelte';
	import FilterControl from './gantt/FilterControl.svelte';

	let { app, view = $bindable() }: { app: AppState; view: FilterView | null } = $props();

	const filter = $derived(app.ganttFilter);
	const result = $derived(app.run?.lastGood?.result ?? null);
	/** The flags are read from the index only when they are wanted. */
	let open = $state(false);

	const people = $derived.by(() => {
		if (!app.index) return [];
		const order = resourceOrder(result);
		return assignable(app.index).map((r, i) => ({ ...r, index: order.get(r.id) ?? i }));
	});
	const flags = $derived(
		app.index && app.workspace && (filter.flag !== null || open)
			? taskFlags(
					{
						tasks: app.index.tasks,
						references: app.index.references,
						includes: app.workspace.snapshot().includes,
					},
					result,
				)
			: new Map<string, ReadonlySet<string>>(),
	);
	const found = $derived(
		applyFilter(app.outline.tasks, filter.value, {
			flags,
			ofPerson: filter.person === null ? new Set() : tasksOfPerson(result, filter.person),
		}),
	);
	// Before the list draws, so that it never shows the tree of the filter before.
	$effect.pre(() => {
		view = found;
	});
</script>

<FilterControl
	{people}
	flags={open ? flagChoices(app.outline.tasks, flags) : []}
	person={filter.person}
	flag={filter.flag}
	matches={found?.matched.size ?? null}
	onperson={(id) => filter.setPerson(id)}
	onflag={(f) => filter.setFlag(f)}
	onclear={() => filter.clear()}
	onopen={(on) => (open = on)}
/>
