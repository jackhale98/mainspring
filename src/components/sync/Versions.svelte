<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The past versions of a GitHub plan, inside the Sync panel (phase-4.md 44, T42): the commits that touched
	its folder on this branch, newest first, a page at a time: the message's first line, who and when. A
	press opens that version read only, under its bar (VersionBar.svelte). What a press does is
	lib/state/plan-versions.ts.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { errorOf } from '../../lib/state/plan-files';
	import { metaOf, subjectOf } from '../../lib/state/plan-versions';
	import type { PlanVersion } from '../../lib/storage/github/versions';
	import { versionProblem, versionStrings as V } from '../../lib/strings-versions';

	interface Props {
		app: AppState;
		close?: (() => void) | undefined;
	}
	let { app, close }: Props = $props();
	const P = V.versions;

	let items = $state.raw<readonly PlanVersion[]>([]);
	let more = $state(true);
	let page = 0;
	let loading = $state(false);
	let problem = $state('');
	/** The version being opened. */
	let busy = $state<string | null>(null);
	const abort = new AbortController();
	onMount(() => {
		void load();
		return () => abort.abort();
	});

	async function load(): Promise<void> {
		if (loading) return;
		loading = true;
		problem = '';
		try {
			const from = items[0]?.sha ?? null;
			const r = await app.versions((m, h) => m.versions(h, page + 1, from, abort.signal));
			page++;
			items = [...items, ...r.versions];
			more = r.more;
		} catch (e) {
			if (!abort.signal.aborted) problem = versionProblem(errorOf(e).kind);
		} finally {
			loading = false;
		}
	}

	async function open(v: PlanVersion): Promise<void> {
		if (busy !== null) return;
		if (app.past?.version.sha === v.sha) return close?.();
		busy = v.sha;
		problem = '';
		try {
			const r = await app.versions((m, h) => m.openVersion(h, v));
			if (r.kind === 'done') close?.();
			else if (r.kind === 'no-plan') problem = P.noPlan;
			else if (r.kind === 'failed') problem = versionProblem(r.error.kind);
		} catch (e) {
			problem = versionProblem(errorOf(e).kind);
		} finally {
			busy = null;
		}
	}
</script>

<div class="list-view" data-testid="versions">
	<p class="hint">{P.hint}</p>
	{#if problem}
		<p class="problem" role="alert">{problem}</p>
	{/if}
	{#if items.length > 0}
		<ul>
			{#each items as v (v.sha)}
				{@const here = app.past?.version.sha === v.sha}
				<li>
					<button
						type="button"
						class="row"
						data-version={v.sha}
						aria-current={here ? 'true' : undefined}
						aria-disabled={busy !== null ? 'true' : undefined}
						onclick={() => open(v)}
					>
						<span class="name">{subjectOf(v)}<span class="sub">{metaOf(v)}</span></span>
						{#if here}<span class="tag on">{P.open}</span>
						{:else if busy === v.sha}<span class="tag" role="status">{V.loading}</span>{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if loading}
		<p class="hint" role="status">{V.loading}</p>
	{:else if problem && items.length === 0}
		<button type="button" class="wide" onclick={load}>{V.retry}</button>
	{:else if more}
		<button type="button" class="wide" onclick={load}>{P.older}</button>
	{:else if items.length === 0}
		<p class="hint">{P.none}</p>
	{/if}
</div>
