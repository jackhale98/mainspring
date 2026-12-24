<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The status date in the head of the phone's Plan tab (ADR-0029): the Work view's button and card, so that
	the freeze is beside the date here too. A lazy chunk, once there is a schedule. It imports nothing of the
	freeze: every phone fetches it, and the freeze comes with the card (load.ts).
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { workStrings as S } from '../../lib/strings-work';
	import StatusDate from '../work/StatusDate.svelte';

	let { app }: { app: AppState } = $props();

	/** The status date as a day of the plan's zone, with the year when it is not this one. */
	const text = $derived.by(() => {
		const project = app.run?.lastGood?.result.project;
		if (!project) return null;
		const at = new Date(project.now);
		const day = new Intl.DateTimeFormat(undefined, {
			month: 'short',
			day: 'numeric',
			timeZone: project.timezone ?? 'UTC',
			...(at.getUTCFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
		});
		return S.asOf(day.format(at));
	});
</script>

{#if text !== null}
	<p><StatusDate {app} {text} align="end" /></p>
{/if}

<style>
	p {
		/* The row is as high as its buttons, so this one can be as well. */
		--status-date-size: var(--size-tap);
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		text-align: end;
	}
</style>
