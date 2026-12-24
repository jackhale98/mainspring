<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The status date in the head of the phone's Plan tab (ADR-0029): the Work view's button and card, so that
	the freeze is beside the date here too. A lazy chunk, once there is a schedule.
-->
<script lang="ts">
	import { createTimeZoneHost } from '../../engine/timezone';
	import { memoZones } from '../../lib/gantt/zones';
	import type { AppState } from '../../lib/state/app.svelte';
	import { dayText } from '../../lib/state/freeze-flow.svelte';
	import { freezeStrings as S } from '../../lib/strings-freeze';
	import { lastFreezeDay } from '../../lib/tjp/edit/freeze-plan';
	import StatusDate from '../work/StatusDate.svelte';

	let { app }: { app: AppState } = $props();
	const zones = memoZones(createTimeZoneHost());

	const text = $derived.by(() => {
		const project = app.run?.lastGood?.result.project;
		if (!project) return null;
		return S.asOf(dayText(lastFreezeDay(project, Date.parse(project.now) / 1000, zones)));
	});
</script>

{#if text !== null}
	<p><StatusDate {app} {text} align="end" /></p>
{/if}

<style>
	p {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		white-space: nowrap;
	}
</style>
