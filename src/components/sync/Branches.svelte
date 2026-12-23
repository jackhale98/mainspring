<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The branches of a GitHub plan's repository, inside the Sync panel (phase-4.md 44, T42): a press opens the
	plan on that branch, as it was left on this device or read from GitHub; the open one is first and
	marked, and the default one is marked once GitHub says which it is. "New branch…" asks for a name in
	place, and the plan moves there with what is not committed. Merging stays on GitHub: the last link goes
	there. What a press does is lib/state/plan-versions.ts.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { branchProblem, type Branches } from '../../lib/state/plan-versions';
	import { errorOf } from '../../lib/state/plan-files';
	import type { GitHubLocation } from '../../lib/storage/types';
	import { versionProblem, versionStrings as V } from '../../lib/strings-versions';

	interface Props {
		app: AppState;
		location: GitHubLocation;
		close?: (() => void) | undefined;
	}
	let { app, location, close }: Props = $props();
	const B = V.branches;
	const uid = $props.id();

	let list = $state.raw<Branches | null>(null);
	let main = $state<string | null>(null);
	let problem = $state('');
	/** The branch being opened, or `''` while one is made; null at rest. */
	let busy = $state<string | null>(null);
	let making = $state(false);
	let name = $state('');
	let nameProblem = $state('');
	let field: HTMLInputElement | undefined = $state();
	let newButton: HTMLButtonElement | undefined = $state();
	/** The branches with something not committed, and the one pressed while the open one is such. */
	let uncommitted = $state.raw<ReadonlySet<string>>(new Set());
	let asking = $state<string | null>(null);
	let root: HTMLElement | undefined = $state();
	const abort = new AbortController();
	onMount(() => {
		void load();
		return () => abort.abort();
	});

	async function load(): Promise<void> {
		problem = '';
		try {
			list = await app.versions((m, h) => m.branches(h, abort.signal));
			uncommitted = await app.versions((m, h) => m.uncommitted(h)).catch(() => uncommitted);
			main = await list.main;
		} catch (e) {
			if (!abort.signal.aborted) problem = versionProblem(errorOf(e).kind);
		}
	}

	/** A press on a branch: what is not committed stays behind, so that is said first. */
	async function press(branch: string): Promise<void> {
		if (busy !== null) return;
		if (branch === location.branch) return open(branch);
		busy = branch;
		uncommitted = await app.versions((m, h) => m.uncommitted(h)).catch(() => uncommitted);
		busy = null;
		if (!uncommitted.has(location.branch)) return open(branch);
		asking = branch;
		await tick();
		root?.querySelector<HTMLElement>('.stay .primary')?.focus();
	}

	async function stay(): Promise<void> {
		const at = asking;
		asking = null;
		await tick();
		root?.querySelector<HTMLElement>(`[data-branch="${CSS.escape(at ?? '')}"]`)?.focus();
	}

	async function open(branch: string): Promise<void> {
		if (busy !== null) return;
		const from = asking === null ? null : location.branch;
		busy = branch;
		problem = '';
		try {
			const r = await app.versions((m, h) => m.switchBranch(h, branch));
			if (r.kind === 'done') {
				if (from !== null) app.edits?.say(B.nowLeft(branch, from), true);
				else if (branch !== location.branch) app.edits?.say(B.now(branch), true);
				close?.();
			} else if (r.kind === 'no-plan') problem = B.noPlan(branch);
			else if (r.kind === 'failed') problem = versionProblem(r.error.kind);
		} catch (e) {
			problem = versionProblem(errorOf(e).kind);
		} finally {
			busy = null;
		}
	}

	async function ask(): Promise<void> {
		making = true;
		nameProblem = '';
		await tick();
		field?.focus();
	}

	async function cancel(): Promise<void> {
		making = false;
		await tick();
		newButton?.focus();
	}

	async function make(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		if (busy !== null) return;
		const want = name.trim();
		const bad = branchProblem(
			want,
			location.branch,
			list?.items.map((b) => b.name),
		);
		if (bad) {
			nameProblem = B.problem[bad];
			field?.focus();
			return;
		}
		busy = '';
		nameProblem = '';
		try {
			const r = await app.versions((m, h) => m.newBranch(h, want));
			if (r.kind === 'done') {
				app.edits?.say(B.now(want), true);
				close?.();
			} else nameProblem = r.kind === 'failed' ? versionProblem(r.error.kind) : B.problem[r.kind];
		} catch (e) {
			nameProblem = versionProblem(errorOf(e).kind);
		} finally {
			busy = null;
		}
	}

	const segments = (s: string): string => s.split('/').map(encodeURIComponent).join('/');
	const url = $derived(
		`https://github.com/${segments(`${location.owner}/${location.repo}`)}/tree/${segments(location.branch)}`,
	);
</script>

<div class="list-view" data-testid="branches" bind:this={root}>
	<p class="hint">{B.hint}</p>
	{#if making}
		<form onsubmit={make} novalidate>
			<label for="{uid}-name">{B.name}</label>
			<input
				id="{uid}-name"
				type="text"
				autocomplete="off"
				autocapitalize="none"
				spellcheck="false"
				bind:this={field}
				bind:value={name}
				aria-invalid={nameProblem !== '' ? 'true' : undefined}
				aria-describedby="{uid}-hint {uid}-problem"
			/>
			<p class="hint" id="{uid}-hint">{B.makeHint}</p>
			<p class="problem" id="{uid}-problem" role="alert">{nameProblem}</p>
			<div class="buttons">
				<button type="button" onclick={cancel}>{B.cancel}</button>
				<button type="submit" class="primary" aria-disabled={busy !== null ? 'true' : undefined}
					>{busy === '' ? B.creating : B.create}</button
				>
			</div>
		</form>
	{:else if !app.readOnly}
		<button type="button" class="wide" data-action="new-branch" bind:this={newButton} onclick={ask}
			>{B.make}</button
		>
	{/if}
	{#if problem}
		<p class="problem" role="alert">{problem}</p>
	{/if}
	{#if list}
		<ul>
			{#each list.items as b (b.name)}
				{@const here = b.name === list.current}
				<li>
					<button
						type="button"
						class="row"
						data-branch={b.name}
						aria-current={here ? 'true' : undefined}
						aria-disabled={busy !== null ? 'true' : undefined}
						onclick={() => void press(b.name)}
					>
						<span class="name"
							>{b.name}{#if uncommitted.has(b.name)}<span class="sub">{B.uncommitted}</span
								>{/if}</span
						>
						{#if b.name === main}<span class="tag">{B.main}</span>{/if}
						{#if here}<span class="tag on">{B.current}</span>
						{:else if busy === b.name}<span class="tag" role="status">{V.loading}</span>{/if}
					</button>
					{#if asking === b.name}
						<div class="stay" role="group" aria-label={B.uncommitted}>
							<p>{B.stay(location.branch)}</p>
							<div class="buttons">
								<button
									type="button"
									class="primary"
									aria-disabled={busy !== null ? 'true' : undefined}
									onclick={() => void open(b.name)}>{B.switch}</button
								>
								{#if !app.past && !app.readOnly}
									<button
										type="button"
										onclick={() => {
											close?.();
											app.commitOpen = true;
										}}>{B.commit}</button
									>
								{/if}
								<button type="button" onclick={() => void stay()}>{B.cancel}</button>
							</div>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{:else if problem}
		<button type="button" class="wide" onclick={load}>{V.retry}</button>
	{:else}
		<p class="hint" role="status">{V.loading}</p>
	{/if}
	<p class="hint">
		<a href={url} target="_blank" rel="noopener noreferrer"
			>{B.github}<span class="sr-only"> {B.newTab}</span></a
		>
	</p>
</div>

<style>
	.stay {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3) var(--space-3);
	}
	.stay p {
		margin: 0;
		line-height: var(--leading);
	}
	/* The three fit on one line of the desktop's panel. */
	.stay .buttons button {
		padding-inline: var(--space-3);
	}
	form {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	label {
		font-weight: 600;
	}
	input {
		min-block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: max(1rem, var(--text-sm));
	}
	input:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
