<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Choosing a repository, the second step of the GitHub sheet (phase-4.md 7.3, 11.1; T15): the
	repositories the signed-in account can write to, with a filter. A repository that is archived, or that
	the account can only read, is listed with its reason and cannot be picked (`rowOf`). The lists says
	plainly when it is loading, empty (no repository reached: what to do on GitHub, by kind of sign-in),
	failed (offline, rate-limited, no longer signed in) and when the filter matches none. The arrow keys,
	Home and End move between the rows, as in the plan chooser.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { githubInstallUrl } from '../../lib/storage/github/config';
	import type { GitHubFlow } from '../../lib/state/github-flow.svelte';
	import { rowOf } from '../../lib/state/github-pick.svelte';
	import { githubStrings as G } from '../../lib/strings-github';
	import Icon from '../Icon.svelte';
	import GitHubNote from './GitHubNote.svelte';

	interface Props {
		flow: GitHubFlow;
	}
	let { flow }: Props = $props();

	const R = G.repos;
	const pick = $derived(flow.pick);
	const uid = $props.id();
	let heading: HTMLHeadingElement | undefined = $state();
	let list: HTMLElement | undefined = $state();
	const login = $derived(flow.account?.login ?? '');

	$effect(() => {
		void tick().then(() => heading?.focus());
	});

	/** At least one row can be picked. */
	const usable = $derived(
		pick.repos.state === 'ready' && pick.repos.items.some((r) => rowOf(r, pick.readOnly) === 'ok'),
	);
	const failed = $derived(pick.repos.state === 'error' ? pick.repos.error : null);

	/** Where the app gets its repositories; a token's are chosen on GitHub's token page instead. */
	const installUrl = $derived(flow.account?.kind === 'app' ? githubInstallUrl() : null);
	/** The person went to GitHub to choose repositories: coming back reads the list again. */
	let away = false;
	function back(): void {
		if (!away || document.visibilityState !== 'visible') return;
		away = false;
		void pick.loadRepos();
	}

	function onkeydown(e: KeyboardEvent): void {
		const all = list ? [...list.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')] : [];
		const at = all.indexOf(document.activeElement as HTMLButtonElement);
		let next: number | null = null;
		if (e.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % all.length;
		else if (e.key === 'ArrowUp')
			next = at < 0 ? all.length - 1 : (at - 1 + all.length) % all.length;
		else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = all.length - 1;
		if (next === null || all.length === 0) return;
		e.preventDefault();
		all[next]?.focus();
	}
</script>

<svelte:document onvisibilitychange={back} />

{#snippet install(label: string, primary: boolean)}
	{#if installUrl}
		<a
			class="link-button"
			class:primary
			class:secondary={!primary}
			href={installUrl}
			target="_blank"
			rel="noopener noreferrer"
			data-action="install-github"
			onclick={() => (away = true)}
			>{label}<span class="sr-only">. {G.signIn.device.opensNewTab}</span></a
		>
	{/if}
{/snippet}

<div class="repos" data-testid="github-repos">
	<h3 tabindex="-1" bind:this={heading}>{R.heading}</h3>
	<div class="who">
		<span>{R.signedInAs(login)}</span>
		<button type="button" class="plain" onclick={() => flow.changeAccount()}
			>{R.switchAccount}</button
		>
	</div>

	{#if pick.repos.state === 'loading' || pick.repos.state === 'idle'}
		<GitHubNote kind="loading" text={R.loading} testid="github-repos-loading" />
	{:else if failed}
		{#if failed.kind === 'auth'}
			<GitHubNote
				kind="error"
				text={G.failure(failed)}
				retry={() => flow.signedOut()}
				retryLabel={G.signIn.heading}
				testid="github-repos-error"
			/>
		{:else}
			<GitHubNote
				kind="error"
				text={G.failure(failed)}
				retry={() => void pick.loadRepos()}
				testid="github-repos-error"
			/>
		{/if}
	{:else if pick.repos.state === 'ready'}
		{#if pick.repos.items.length === 0}
			<GitHubNote
				kind="empty"
				text={flow.account?.kind === 'app' ? R.none.app : R.none.token}
				retry={() => void pick.loadRepos()}
				retryLabel={G.buttons.refresh}
				testid="github-repos-empty"
			/>
			<div class="pair">{@render install(R.install, true)}</div>
		{:else}
			<div class="field">
				<label for="{uid}-filter">{R.filter}</label>
				<input
					id="{uid}-filter"
					type="search"
					class="input"
					autocomplete="off"
					spellcheck="false"
					placeholder={R.filterPlaceholder}
					bind:value={flow.pick.filter}
				/>
			</div>
			{#if !usable}<p class="hint" role="status">{R.noneWritable}</p>{/if}
			<!-- The arrows move between the rows: the keys belong to the list, which is not itself a control. -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<ul
				class="list"
				bind:this={list}
				{onkeydown}
				aria-label={R.heading}
				data-testid="github-repo-list"
			>
				{#each pick.shown as r (r.fullName)}
					{@const row = rowOf(r, pick.readOnly)}
					<li>
						<button
							type="button"
							class="row"
							data-repo={r.fullName}
							data-row={row}
							disabled={row !== 'ok'}
							onclick={() => void pick.chooseRepo(r)}
						>
							<span class="text">
								<span class="name">{r.fullName}</span>
								<span class="sub"
									>{r.private ? R.private : R.public}{row === 'archived'
										? ` · ${R.archived}`
										: row === 'read-only'
											? ` · ${R.readOnly}`
											: ''}</span
								>
							</span>
							{#if row === 'ok'}<Icon name="chevronRight" size={16} />{:else}<Icon
									name="lock"
									size={16}
								/>{/if}
						</button>
					</li>
				{:else}
					<li class="hint" role="status">{R.noMatch(pick.filter.trim())}</li>
				{/each}
			</ul>
			{#if installUrl}<p class="hint">{R.missing}</p>{/if}
			<div class="pair">
				{@render install(R.addMore, false)}
				<button type="button" class="plain" onclick={() => void pick.loadRepos()}
					>{G.buttons.refresh}</button
				>
			</div>
		{/if}
	{/if}
</div>

<style>
	.repos {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	h3:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.who {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		color: var(--color-text-muted);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	label {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: var(--leading);
	}
	.list {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.row:disabled {
		opacity: 0.7;
		cursor: not-allowed;
	}
	.link-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		text-decoration: none;
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
