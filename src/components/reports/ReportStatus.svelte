<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The lines above a report: that the plan has changed since, how long making it has taken so far, and why
	there is none. Lines and buttons have the view's styles.
-->
<script lang="ts">
	import type { ReportFormat } from '../../engine/reports-protocol';
	import type { ReportsProblem } from '../../lib/state/reports.svelte';
	import { reportsStrings as S } from '../../lib/strings-reports';

	interface Props {
		/** What is shown is of an earlier state of the plan. */
		stale: boolean;
		/** `since`: as `performance.now()`. */
		making: { readonly name: string; readonly since: number } | null;
		problem: ReportsProblem | null;
		/** Why there is no plan to report on; null when there is. */
		waiting: string | null;
		files: readonly ReportFormat[];
		hasPage: boolean;
		/** Its page is on screen. */
		made: boolean;
		onupdate: () => void;
		onmake: () => void;
		oncancel: () => void;
	}
	let { stale, making, problem, waiting, files, hasPage, made, onupdate, onmake, oncancel }: Props =
		$props();

	const since = $derived(making?.since ?? null);
	let clock = $state(0);
	$effect(() => {
		if (since === null) return;
		const at = (): void => void (clock = Math.floor((performance.now() - since) / 1000));
		at();
		const timer = setInterval(at, 1000);
		return () => clearInterval(timer);
	});
</script>

{#if stale}
	<div class="line" role="status">
		<span>{S.stale}</span>
		<button type="button" class="act" onclick={onupdate}>{S.update}</button>
	</div>
{/if}
{#if making}
	<div class="line">
		<span role="status">{S.making(making.name)}</span>
		<span class="clock" aria-hidden="true">{S.seconds(clock)}</span>
		<button type="button" class="act" onclick={oncancel}>{S.cancel}</button>
	</div>
{:else if problem}
	<div class="line" role="alert">
		<span>
			{problem.kind === 'plan' ? S.errors : problem.kind === 'report' ? S.failed : S.loadFailed}
			{#if problem.message}<span class="words">{problem.message}</span>{/if}
		</span>
		{#if problem.kind !== 'plan'}
			<button type="button" class="act" onclick={onmake}>{S.retry}</button>
		{/if}
	</div>
{:else if waiting !== null}
	<p class="line" role="status">{waiting}</p>
{:else if !hasPage}
	<p class="line">{S.fileOnly(files.map((f) => S.formats[f]).join(', '))}</p>
{:else if !made}
	<div class="line">
		<button type="button" class="act" onclick={onmake}>{S.make}</button>
	</div>
{/if}

<style>
	.words {
		display: block;
		color: var(--color-text-muted);
		overflow-wrap: anywhere;
	}
	.clock {
		color: var(--color-text-muted);
		font-variant-numeric: tabular-nums;
	}
</style>
