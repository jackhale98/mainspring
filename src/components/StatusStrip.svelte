<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What a screen reader hears of the plan's status (phase-1.md 8.2): a visually hidden "Plan status"
	group with the scheduler's state, the finish date with its change, the problem counts and a failure,
	and the live region that speaks once per settled run. The visible status and its controls are the
	top bar's button on every layout (app/StatusButton.svelte; ADR-0025 #2): there is no footer.
-->
<script lang="ts">
	import type { AppState } from '../lib/state/app.svelte';
	import { announcesRun, type StatusKind } from '../lib/state/status';
	import { strings } from '../lib/strings';

	interface Props {
		app: AppState;
		/**
		 * The Gantt is on screen and says what a reschedule moved (its treegrid's live region), so
		 * a plain ok run after an ok run is not announced twice. Everything else is
		 * (`announcesRun`): problems, warnings, and an ok run after a problem.
		 */
		quiet?: boolean;
	}
	let { app, quiet = false }: Props = $props();

	const s = $derived(app.status);

	/** The sentence a screen reader hears when a run settles; empty until the first one does. */
	let announcement = $state('');
	/** The kind of the run before this one (null at the start, and while another plan loads). */
	let previous: StatusKind | null = null;
	$effect(() => {
		const v = s;
		if (!v) return;
		if (v.kind === 'booting' || v.kind === 'idle') previous = null;
		if (v.kind === 'scheduling' || v.kind === 'booting' || v.kind === 'idle') return;
		const say = announcesRun(v, previous, quiet);
		previous = v.kind;
		// Skipping clears the region, so the next problem is a change in it and is always spoken.
		if (!say) {
			announcement = '';
			return;
		}
		const parts = [v.failure ?? v.label];
		if (v.finish)
			parts.push(`${strings.status.finish} ${v.finish}${v.delta ? `, ${v.delta}` : ''}`);
		parts.push(v.counts);
		announcement = parts.join('. ');
	});
</script>

<div class="sr-only" role="group" aria-label={strings.status.region}>
	<div role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
	{#if s}
		<p class="state" data-kind={s.kind}>{s.label}</p>
		<p class="finish">
			<span class="key">{strings.status.finish}</span>
			{#if s.finish}
				<time datetime={app.run?.finish?.date}>{s.finish}</time>
				{#if s.delta}<span class="delta">{s.delta}</span>{/if}
				{#if s.outdated}<span class="badge">{strings.status.lastGood}</span>{/if}
			{:else}
				<span class="zone">{strings.status.noFinish}</span>
			{/if}
		</p>
		<p class="counts">{s.counts}</p>
		{#if s.unlocated.length > 0}<p>{strings.status.unlocated(s.unlocated.length)}</p>{/if}
		{#if s.failure}<p class="failure">{s.failure}</p>{/if}
	{/if}
</div>
