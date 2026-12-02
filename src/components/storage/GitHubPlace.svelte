<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Choosing a branch and a folder, the third step of the GitHub sheet (phase-4.md 7.3, 11.1, 18.22;
	T15), and then Open or Save here. The branch is a select with the default first. The folder is a
	field, filled from the list of folders that hold a plan (Open) or with a name made from the plan
	(Save), and checked as it is typed (`folderOf`: no `..`, empty part or `.git`); a list that cannot be
	loaded leaves the field usable. What went wrong is said under the field, in the words of
	strings-github.ts (`PickProblem`): the folder holds plan files (Save never overwrites), holds none
	("New plan here"), the repository is empty, the sign-in is gone, or GitHub failed.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { GitHubFlow } from '../../lib/state/github-flow.svelte';
	import { githubStrings as G } from '../../lib/strings-github';
	import Select from '../ui/Select.svelte';
	import GitHubNote from './GitHubNote.svelte';

	interface Props {
		flow: GitHubFlow;
	}
	let { flow }: Props = $props();

	const P = G.place;
	const pick = $derived(flow.pick);
	const uid = $props.id();
	const ids = {
		folder: `${uid}-folder`,
		hint: `${uid}-hint`,
		error: `${uid}-error`,
		branch: `${uid}-branch`,
	};
	let heading: HTMLHeadingElement | undefined = $state();
	const save = $derived(pick.mode === 'save');
	const dirProblem = $derived(pick.dir.ok ? null : pick.dir.problem);
	const empty = $derived(pick.problem?.kind === 'empty');
	const branches = $derived(pick.branches.state === 'ready' ? pick.branches.items : []);
	const folders = $derived(pick.folders.state === 'ready' ? pick.folders.items : []);
	const ready = $derived(pick.location !== null && !pick.taken && !empty && pick.working === null);

	$effect(() => {
		void tick().then(() => heading?.focus());
	});

	function submit(e: SubmitEvent): void {
		e.preventDefault();
		if (!ready) return;
		void (save ? pick.save() : pick.open());
	}
</script>

<form class="place" novalidate onsubmit={submit} data-testid="github-place">
	<h3 tabindex="-1" bind:this={heading}>{P.heading}</h3>
	<div class="repo">
		<span class="label">{P.repo}</span>
		<span class="value" data-testid="github-picked-repo">{pick.repo?.fullName}</span>
		<button type="button" class="plain" onclick={() => pick.leaveRepo()}>{P.change}</button>
	</div>

	{#if empty}
		<GitHubNote
			kind="empty"
			text={G.problem.empty}
			retry={() => pick.repo && void pick.chooseRepo(pick.repo)}
			testid="github-empty-repo"
		/>
	{:else}
		<div class="field">
			<label for={ids.branch}>{P.branch}</label>
			{#if pick.branches.state === 'error'}
				<GitHubNote
					kind="error"
					text={G.failure(pick.branches.error)}
					retry={() => pick.repo && void pick.chooseRepo(pick.repo)}
				/>
			{:else if pick.branches.state !== 'ready'}
				<p class="hint" role="status">{P.branchLoading}</p>
			{:else}
				<Select
					id={ids.branch}
					value={pick.branch}
					onchange={(v) => void pick.chooseBranch(v)}
					options={branches.map((b) => ({
						value: b.name,
						label: b.name === pick.repo?.defaultBranch ? P.defaultBranch(b.name) : b.name,
					}))}
				/>
			{/if}
		</div>

		<div class="field">
			<label for={ids.folder}>{P.folder}</label>
			<input
				id={ids.folder}
				type="text"
				class="input"
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				placeholder={P.topFolder}
				bind:value={flow.pick.dirText}
				aria-invalid={dirProblem !== null || pick.taken}
				aria-describedby="{ids.hint}{dirProblem || pick.taken ? ` ${ids.error}` : ''}"
				oninput={() => pick.clearProblem()}
			/>
			<p class="hint" id={ids.hint}>{P.folderHint[save ? 'save' : 'open']}</p>
			{#if dirProblem}
				<p class="error" id={ids.error} role="alert">{P.folderProblem[dirProblem]}</p>
			{:else if pick.taken}
				<p class="error" id={ids.error} role="alert" data-testid="github-taken">{P.taken}</p>
			{/if}
		</div>

		<div class="folders" data-testid="github-folders">
			<h4>{save ? P.folders.headingSave : P.folders.heading}</h4>
			{#if pick.folders.state === 'loading'}
				<GitHubNote kind="loading" text={P.folders.loading} />
			{:else if pick.folders.state === 'error'}
				<GitHubNote
					kind="error"
					text={`${G.failure(pick.folders.error)} ${P.folders.failed}`}
					retry={() => void pick.retryFolders()}
				/>
			{:else if folders.length === 0 && pick.folders.state === 'ready'}
				<p class="hint">{P.folders.none[save ? 'save' : 'open']}</p>
			{:else}
				<ul class="list">
					{#each folders as f (f.dir)}
						<li>
							<button
								type="button"
								class="row"
								data-folder={f.dir}
								aria-pressed={pick.dir.ok && pick.dir.dir === f.dir}
								disabled={save}
								onclick={() => {
									pick.dirText = f.dir;
									pick.clearProblem();
								}}
							>
								<span class="text">
									<span class="name">{f.dir === '' ? P.topFolder : f.dir}</span>
									<span class="sub">{P.folders.plans(f.plans)}</span>
								</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>

		{#if pick.problem}
			{@const p = pick.problem}
			{#if p.kind === 'exists'}
				<GitHubNote kind="error" text={G.problem.exists(p.files)} testid="github-problem" />
			{:else if p.kind === 'no-plan'}
				<div class="noplan" data-testid="github-problem">
					<GitHubNote kind="empty" text={G.problem.noPlan(pick.dir.ok ? pick.dir.dir : '')} />
					<p class="hint">{G.problem.newPlanHint}</p>
					<div class="pair">
						<button type="button" class="primary" onclick={() => void pick.newPlanHere()}
							>{G.problem.newPlanHere}</button
						>
					</div>
				</div>
			{:else if p.kind === 'signed-out'}
				<GitHubNote
					kind="error"
					text={G.problem.signedOut}
					retry={() => flow.signedOut()}
					retryLabel={G.signIn.heading}
					testid="github-problem"
				/>
			{:else if p.kind === 'denied'}
				<GitHubNote kind="error" text={G.problem.denied} testid="github-problem" />
			{:else if p.kind === 'new-plan'}
				<GitHubNote kind="error" text={G.problem.newPlan(p.error)} testid="github-problem" />
			{:else if p.kind === 'error'}
				<GitHubNote
					kind="error"
					text={G.failure(p.error)}
					retry={() => void (save ? pick.save() : pick.open())}
					testid="github-problem"
				/>
			{/if}
		{/if}
	{/if}

	<div class="pair foot">
		<button type="button" class="plain" onclick={() => flow.back()}>{G.buttons.back}</button>
		{#if !empty}
			<button
				type="submit"
				class="primary"
				data-action={save ? 'save' : 'open'}
				aria-disabled={ready ? undefined : 'true'}>{save ? P.save : P.open}</button
			>
		{/if}
	</div>
</form>

<style>
	.place {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	h3:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	h4 {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.repo {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.repo .label {
		color: var(--color-text-muted);
	}
	.repo .value {
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.field,
	.folders {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-inline-size: 0;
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
	.error {
		margin: 0;
		color: var(--color-ruby-ink);
		font-size: var(--text-xs);
	}
	.list {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.row[aria-pressed='true'] {
		background: var(--color-row-selected);
		font-weight: 600;
	}
	.row:disabled {
		opacity: 0.75;
		cursor: default;
	}
	.noplan {
		display: grid;
		gap: var(--space-2);
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.foot {
		justify-content: flex-end;
		margin-block-start: var(--space-2);
	}
</style>
