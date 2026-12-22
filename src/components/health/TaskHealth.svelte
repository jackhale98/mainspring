<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A task's own findings in its details (phase-4.md 40, T35): the health panel's rows about it, with the
	same fixes. A lazy chunk with the panel's rows: most tasks have none.
-->
<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { fixEnv } from '../../lib/health/fix-env';
	import { findingKey } from '../../lib/health/panel-model';
	import { assignable } from '../../lib/inspector/task';
	import type { AppState } from '../../lib/state/app.svelte';
	import FindingRow from './FindingRow.svelte';

	let { app, task }: { app: AppState; task: string } = $props();

	const findings = $derived(app.health.byTask.get(task) ?? []);
	const basis = $derived(app.health.basis);
	const people = $derived(app.index ? assignable(app.index) : []);
	const open = new SvelteSet<string>();
	// The details are where the fixes happen: nothing is in the way of them.
	// svelte-ignore state_referenced_locally
	const env = fixEnv(app, () => Promise.resolve());
</script>

{#if basis}
	<ul data-testid="task-health">
		{#each findings as finding, i (`${findingKey(finding)}#${i}`)}
			{@const key = findingKey(finding)}
			<FindingRow
				{finding}
				text={basis}
				{env}
				{people}
				itemKey={key}
				pos={i}
				size={findings.length}
				current={false}
				own
				open={open.has(key)}
				onopen={(on) => void (on ? open.add(key) : open.delete(key))}
				onselect={(id) => void app.showInGantt(id, null)}
				onshowgantt={(id, person) => void app.showInGantt(id, person)}
			/>
		{/each}
	</ul>
{/if}

<style>
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
</style>
