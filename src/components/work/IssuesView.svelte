<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Issues part of the Work view (phase-5.md, release 2; ADR-0021): the issues of the repository the plan
	is in, as a list or a board. A lazy chunk: WorkView imports it when the part is first opened, and
	GitHub is asked for nothing before that. What is shown and sent is issues-state.svelte.ts; the board, its
	drag and its keys are the plan's (WorkGroups, card-list.svelte.ts).
	Over 400 lines because the controls in the view's bar, the list and their styles are one screen.
-->
<script module lang="ts">
	/** The last repository's issues: another part of the view, and back, neither asks again nor loses a change. */
	let last: {
		key: string;
		client: GitHubClient;
		s: IssuesState;
		online: Online;
		stop: () => void;
	} | null = null;

	function issuesOf(location: GitHubLocation): { s: IssuesState; online: Online } {
		const key = `${location.account} ${location.owner}/${location.repo}`;
		const client = githubClient();
		if (last?.key === key && last.client === client) return last;
		last?.stop();
		const signedIn = async (account: string): Promise<boolean> =>
			(await client.store.get(account)) !== null;
		const online = new Online();
		let s: IssuesState | undefined;
		// Its own root: it lives longer than the view that asks for it first.
		const off = $effect.root(() => {
			s = new IssuesState({
				account: location.account,
				host: createGitHubIssues(client.api, location),
				store: createIssueStore({ signedIn }),
				signedIn: () => signedIn(location.account),
				online: () => online.value,
			});
		});
		const made = s!;
		const stop = (): void => {
			made.dispose();
			online.dispose();
			off();
		};
		last = { key, client, s: made, online, stop };
		return last;
	}
</script>

<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { createIssueStore } from '../../lib/issues/cache';
	import { createGitHubIssues } from '../../lib/issues/github';
	import { tasksByIssue } from '../../lib/issues/links';
	import type { IssueStatus } from '../../lib/issues/types';
	import type { AppState } from '../../lib/state/app.svelte';
	import { Online } from '../../lib/state/online.svelte';
	import { browserStorage } from '../../lib/state/storage';
	import type { GitHubClient } from '../../lib/storage/github/github-client';
	import { githubClient } from '../../lib/storage/github/github-shared';
	import type { GitHubLocation } from '../../lib/storage/types';
	import { issueStrings as S } from '../../lib/strings-issues';
	import { workStrings as W } from '../../lib/strings-work';
	import { readIssueLayout, writeIssueLayout } from '../../lib/work/prefs';
	import type { IssueLayout } from '../../lib/work/types';
	import Icon from '../Icon.svelte';
	import SegmentTabs from '../people/SegmentTabs.svelte';
	import Select from '../ui/Select.svelte';
	import { CardList } from './card-list.svelte';
	import { AddForms } from './add-form.svelte';
	import IssueRow from './IssueRow.svelte';
	import { IssuesState } from './issues-state.svelte';
	import IssuesMessage from './IssuesMessage.svelte';
	import NewIssue from './NewIssue.svelte';
	import type { Instead, PartBar } from './types';
	import WorkGroups from './WorkGroups.svelte';

	interface Props {
		app: AppState;
		location: GitHubLocation;
		/** The plan's preference key. */
		plan: string;
		phone: boolean;
		active: boolean;
		/** Opens the selected task's details; undefined while they are on screen beside the view. */
		ondetails: (() => void) | undefined;
		/** The part's controls, in the view's bar. */
		setBar: (bar: PartBar, on: boolean) => void;
	}
	let { app, location, plan, phone, active, ondetails, setBar }: Props = $props();
	const uid = $props.id();
	const storage = browserStorage();
	// WorkView makes another view for another repository.
	const client = githubClient();
	// svelte-ignore state_referenced_locally
	const { s, online } = issuesOf(location);
	// svelte-ignore state_referenced_locally
	s.layout = readIssueLayout(storage, plan);
	const bar: PartBar = { choice, status };
	// svelte-ignore state_referenced_locally
	setBar(bar, true);
	onDestroy(() => setBar(bar, false));
	$effect(() => {
		// Back online, it is asked again.
		void online.value;
		if (active) untrack(() => void s.show());
	});
	/** A pasted token, or the app's sign-in: where its permission is changed. */
	let token = $state(false);
	$effect(() => {
		if (s.problem?.kind !== 'permission') return;
		void client.store
			.get(location.account)
			.then((c) => (token = c?.kind === 'token'))
			.catch(() => undefined);
	});

	function setLayout(layout: IssueLayout): void {
		s.layout = layout;
		s.open = null;
		writeIssueLayout(storage, plan, layout);
	}
	function reconnect(): void {
		app.githubAsk = {
			mode: 'reconnect',
			location,
			why: 'signed-out',
			done: (ok) => {
				if (!ok) return;
				s.note = null;
				void s.load();
			},
		};
	}

	const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
	const date = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
	const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
	const when = (ms: number): string => {
		const d = new Date(ms);
		return d.toDateString() === new Date().toDateString()
			? time.format(d)
			: `${date.format(d)}, ${time.format(d)}`;
	};
	const day = (iso: string): string => {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return '';
		return (d.getFullYear() === new Date().getFullYear() ? date : longDate).format(d);
	};

	let width = $state(0);
	const columns = $derived(s.layout === 'board');
	const swipe = $derived(columns && width < 600);
	const offline = $derived(!online.value);
	const why = `${uid}-why`;
	/** Why nothing can be changed now; the id of the sentence, for the controls it is about. */
	const blocked = $derived(s.canWrite ? undefined : why);
	/** In place of the list. */
	const instead = $derived.by((): Instead | null => {
		if (s.repo?.enabled === false) return 'off';
		if (s.problem?.kind === 'permission') return 'permission';
		if (s.loaded) return null;
		if (offline) return 'offline';
		return s.problem ? 'problem' : 'loading';
	});
	const who = $derived('login' in s.who ? `@${s.who.login}` : s.who.kind);
	/** The plan's tasks that are linked to an issue of this repository. */
	const tasks = $derived(
		app.index ? tasksByIssue(app.index, `${location.owner}/${location.repo}`) : null,
	);
	const forms = new AddForms();
	const empty = $derived(s.issues.length === 0);

	let root: HTMLDivElement | undefined = $state();
	const move = (id: string, to: string): void => {
		const issue = s.byId(id);
		if (issue) void s.move(issue, to as IssueStatus);
	};
	const list = new CardList({
		root: () => root,
		columns: () => columns,
		swipe: () => swipe,
		get open() {
			return s.open;
		},
		get leaving() {
			return s.leaving;
		},
		left: () => (s.leaving = null),
		shut: () => (s.open = null),
		columnOf: (id) => s.byId(id)?.status,
		press: (id) => s.press(id),
		takes: () => true,
		move,
	});
	$effect.pre(() => {
		void s.issues;
		untrack(() => list.follow());
	});
</script>

{#snippet whose()}
	<label class="whose">
		<span class="sr-only">{S.who}</span>
		<Select
			variant="inline"
			data-app-key="filter"
			value={who}
			options={[
				{ value: 'all', label: S.everyone },
				...s.choices.map((l) => ({ value: `@${l}`, label: l === s.me ? S.me(l) : l })),
				{ value: 'none', label: S.unassigned },
			]}
			onchange={(v) =>
				void (s.who = v.startsWith('@')
					? { login: v.slice(1) }
					: { kind: v === 'none' ? 'none' : 'all' })}
		/>
	</label>
{/snippet}

{#snippet choice()}
	{#if phone}
		<button
			type="button"
			class="icon round"
			aria-label={columns ? S.toList : S.toBoard}
			title={columns ? S.toList : S.toBoard}
			onclick={() => setLayout(columns ? 'list' : 'board')}
		>
			<Icon name={columns ? 'format' : 'work'} size={20} />
		</button>
	{:else}
		<SegmentTabs
			items={[
				{ id: 'list', label: S.layouts.list },
				{ id: 'board', label: S.layouts.board },
			]}
			value={s.layout}
			onchange={setLayout}
			label={S.layout}
			prefix="issue-layout"
			kind="radios"
		/>
		{@render whose()}
	{/if}
{/snippet}

{#snippet status()}
	<div class="status" class:phone>
		{#if phone}{@render whose()}{/if}
		{#if s.at !== null}
			<span class="at">{s.loading ? S.refreshing : S.asOf(when(s.at))}</span>
			<button
				type="button"
				class="icon"
				aria-label={S.refresh}
				title={S.refresh}
				aria-disabled={s.loading || !online.value ? 'true' : undefined}
				onclick={() => online.value && void s.load()}><Icon name="retry" size={16} /></button
			>
		{/if}
	</div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (the keys of the rows, which are buttons) -->
<div
	class="issues"
	bind:this={root}
	bind:clientWidth={width}
	onkeydown={(e) => list.keydown(e)}
	data-testid="issues"
>
	{#if s.note}
		<div class="note" role="alert">
			<p>{s.note.text}</p>
			{#if s.note.signIn}<button type="button" class="act" onclick={reconnect}>{S.signIn}</button
				>{/if}
			<button
				type="button"
				class="icon"
				aria-label={S.new.close}
				title={S.new.close}
				onclick={() => (s.note = null)}><Icon name="close" size={16} /></button
			>
		</div>
	{/if}
	{#if instead !== null}
		<IssuesMessage {s} kind={instead} {token} {reconnect} />
	{:else}
		{#if blocked || s.problem}
			<p class="why" id={why} role="status">
				{#if offline}{S.offline(s.at === null ? null : when(s.at))} {S.needsConnection}
				{:else if s.problem}{S.why(s.problem)}
				{:else}{S.loading}{/if}
				{#if s.problem?.kind === 'auth'}
					<button type="button" class="act" onclick={reconnect}>{S.signIn}</button>
				{/if}
			</p>
		{/if}
		<WorkGroups
			groups={s.groups}
			{columns}
			{swipe}
			movable={!blocked}
			idOf={s.idOf}
			titleOf={(i) => ({ name: i.title, path: S.number(i.ref.number) })}
			takes={() => true}
			onmove={(i, to) => void s.move(i, to as IssueStatus)}
			isShut={(g) => s.isShut(g)}
			toggle={(g) => s.toggle(g)}
		>
			{#snippet first()}
				<NewIssue {s} {blocked} />
				{#if empty}<p class="hint">{S.none}</p>
				{:else if s.shown.length === 0}
					<p class="hint">{S.noMatch('login' in s.who ? s.who.login : null)}</p>
				{/if}
			{/snippet}
			{#snippet row(issue, handle)}
				<IssueRow
					{app}
					{s}
					{issue}
					{plan}
					tasks={tasks?.get(issue.ref.number) ?? []}
					{forms}
					{ondetails}
					{day}
					{blocked}
					{...handle}
				/>
			{/snippet}
			{#snippet last(group)}
				{#if group === 'done'}
					<a class="all" href={s.closedLink} target="_blank" rel="noopener noreferrer"
						>{S.allClosed}</a
					>
				{:else if group === 'todo' && s.cut}
					<p class="hint">{S.more(500)}</p>
				{/if}
			{/snippet}
		</WorkGroups>
		{#if columns && !blocked}<p class="keys">{phone ? W.hold : W.keys}</p>{/if}
	{/if}
</div>

<style>
	.issues {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		min-block-size: 0;
	}
	.whose {
		position: relative;
		display: inline-flex;
		align-items: center;
		min-inline-size: 0;
		block-size: var(--gantt-chip-height, 2rem);
		padding-inline: 12px 26px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.whose:has(:global(select:focus-visible)) {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.status {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-1);
		margin-inline-start: auto;
	}
	.status.phone {
		padding: 0 var(--space-3) var(--space-2);
		border-block-end: 1px solid var(--color-gantt-border);
		margin: 0;
	}
	.at {
		margin-inline-start: auto;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}
	.icon {
		flex: none;
		display: grid;
		place-items: center;
		inline-size: var(--size-control);
		block-size: var(--size-control);
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.icon.round {
		border: 1px solid var(--color-border);
		background: var(--color-surface);
		color: var(--color-text);
	}
	.icon:hover {
		background: var(--color-row-hover);
	}
	.icon[aria-disabled='true'] {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.note {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-3);
		margin: var(--space-3) var(--space-3) 0;
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
		border-inline-start: 3px solid var(--color-ruby-ink);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
	}
	.note p {
		flex: 1 1 0;
		margin: 0;
	}
	.why {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		margin: 0;
		padding: var(--space-2) var(--space-4);
		border-block-end: 1px solid var(--color-gantt-border);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.hint,
	.keys {
		font-size: var(--text-xs);
	}
	.hint,
	.keys {
		flex: none;
		margin: 0;
		padding: var(--space-3) var(--space-4);
		color: var(--color-text-muted);
	}
	.keys {
		padding-block-start: 0;
	}
	.act {
		display: inline-grid;
		place-items: center;
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
	}
	.all {
		display: inline-flex;
		align-items: center;
		min-block-size: var(--size-tap);
		padding-inline: var(--space-4);
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: none;
	}
	:global(.columns) :is(.all, .hint) {
		padding-inline: var(--space-1);
	}
	:is(button, a):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.whose,
		.act {
			min-block-size: var(--size-tap);
		}
		.icon {
			inline-size: var(--size-tap);
			block-size: var(--size-tap);
		}
	}
</style>
