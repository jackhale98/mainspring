<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Work view (phase-5.md, release 1; ADR-0022): My work, one person's tasks by what they ask, and the
	Board, every task by its recorded progress. A plan on GitHub has a third part, Issues (release 2; IssuesView,
	a chunk of its own). WorkSlot imports it when it first shows and keeps it
	mounted; its rows are drawn only while it is on screen. It reads the newest good schedule and writes
	only `complete` (work-state.svelte.ts).

	The keys of the rows, and where the focus goes when one moves: card-list.svelte.ts.
-->
<script lang="ts">
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import type { FilterView } from '../../lib/gantt/filter';
	import type { AppState } from '../../lib/state/app.svelte';
	import { followPlan } from '../../lib/state/plan-follow';
	import { workStrings as S } from '../../lib/strings-work';
	import { percentFor } from '../../lib/work/items';
	import type { BoardColumn } from '../../lib/work/types';
	import SegmentTabs from '../people/SegmentTabs.svelte';
	import PlanFilter from '../PlanFilter.svelte';
	import { LazyModule } from '../people/lazy.svelte';
	import ViewFailed from '../people/ViewFailed.svelte';
	import Select from '../ui/Select.svelte';
	import type { PartBar } from './types';
	import AskButton from './AskButton.svelte';
	import Avatar from './Avatar.svelte';
	import { CardList } from './card-list.svelte';
	import StatusDate from './StatusDate.svelte';
	import WorkGroups from './WorkGroups.svelte';
	import WorkRow from './WorkRow.svelte';
	import { WorkState } from './work-state.svelte';

	interface Props {
		app: AppState;
		phone: boolean;
		active: boolean;
		ondetails: (() => void) | undefined;
		setBar: (bar: Snippet | null) => void;
	}
	let { app, phone, active, ondetails, setBar }: Props = $props();
	// The app is one object for the life of the shell.
	// svelte-ignore state_referenced_locally
	const w = new WorkState(app);
	const follow = followPlan(
		(k) => w.use(k),
		(k) => w.rekey(k),
	);
	$effect.pre(() => {
		const serial = app.openSerial;
		const key = app.planKey;
		if (key !== '') untrack(() => follow(serial, key));
	});

	const SEGMENTS = $derived(w.segments.map((id) => ({ id, label: S.segment[id] })));

	$effect(() => {
		if (active) void w.findMe();
	});

	const issues = new LazyModule(() => import('./IssuesView.svelte'));
	const github = $derived(w.segment === 'issues' ? w.github : null);
	$effect(() => {
		if (github && active) issues.load();
	});
	let part = $state.raw<PartBar | null>(null);
	/** Whose bar it is, apart from the rune: a view that goes reads that one as it was before. */
	let owner: PartBar | null = null;
	function partBar(bar: PartBar, on: boolean): void {
		// The next view is made before the one it replaces goes.
		if (!on && owner !== bar) return;
		owner = on ? bar : null;
		part = owner;
	}

	// svelte-ignore state_referenced_locally
	if (!phone) setBar(tools);
	onDestroy(() => setBar(null));

	/** The board's filter is the Gantt's and the Plan tab's (`app.ganttFilter`). */
	let filtered = $state.raw<FilterView | null>(null);
	$effect.pre(() => {
		const keys = filtered?.matched;
		w.kept = keys ? new Set([...keys].map((k) => k.slice('task:'.length))) : null;
	});

	let width = $state(0);
	const columns = $derived(w.segment === 'board');
	/** No room for three columns: they stand in a row that is swiped. */
	const swipe = $derived(columns && width < 600);
	const message = $derived.by(() => {
		if (app.emptyPlan) return S.noTasks;
		if (!w.result) {
			const status = app.run?.status;
			return status === 'errors' || status === 'failed' ? S.noSchedule : S.waiting;
		}
		if (w.items.length === 0) return S.noTasks;
		if (w.segment === 'mine') {
			if (w.people.length === 0) return S.noPeople;
			if (w.person && w.groups.every((g) => g.items.length === 0)) return S.noWork(w.person.name);
		} else if (w.groups.every((g) => g.items.length === 0)) return S.noMatch;
		return null;
	});

	let root: HTMLDivElement | undefined = $state();
	const itemOf = (task: string) => w.items.find((i) => i.task === task);
	const list = new CardList({
		root: () => root,
		columns: () => columns,
		swipe: () => swipe,
		get open() {
			return w.open;
		},
		get leaving() {
			return w.leaving;
		},
		left: () => (w.leaving = null),
		shut: () => (w.open = null),
		columnOf: (task) => itemOf(task)?.column,
		press: (task) => w.press(task),
		takes: (task, to) => {
			const item = itemOf(task);
			return item !== undefined && percentFor(to, item) !== null;
		},
		move: (task, to) => {
			const item = itemOf(task);
			if (item) void w.move(item, to);
		},
	});
	$effect.pre(() => {
		void w.items;
		untrack(() => {
			if (!github) list.follow();
		});
	});
</script>

{#snippet segments()}
	<SegmentTabs
		items={SEGMENTS}
		value={w.segment}
		onchange={(s) => w.setSegment(s)}
		label={S.segments}
		prefix="work-tab"
		kind={phone ? 'tabs' : 'radios'}
		controls="work-panel"
	/>
{/snippet}

{#snippet choice()}
	{#if github}
		{@render part?.choice()}
	{:else if w.segment === 'mine'}
		{#if w.people.length > 0}
			<label class="whose">
				{#if w.person}<Avatar person={w.person} />{/if}
				<span class="sr-only">{S.person}</span>
				<Select
					variant="inline"
					data-app-key="filter"
					value={w.person?.id ?? ''}
					options={[
						...(w.person ? [] : [{ value: '', label: S.choosePerson, disabled: true }]),
						...w.people.map((p) => ({ value: p.id, label: p.name })),
					]}
					onchange={(id) => w.setPerson(id)}
				/>
			</label>
		{/if}
	{:else}
		<PlanFilter {app} bind:view={filtered} />
	{/if}
{/snippet}

<!-- The day the marks are made against: the engine's, not this device's. -->
{#snippet asOf()}
	{#if github}
		{@render part?.status()}
	{:else if w.project}
		<p class="asof">
			<StatusDate
				{app}
				text={w.nowInPlan ? `${S.asOf(w.day(w.now))}, ${S.asOfPlan}` : S.asOf(w.day(w.now))}
				align="end"
			/>
		</p>
	{/if}
{/snippet}

{#snippet tools()}
	{@render segments()}
	{@render choice()}
	{@render asOf()}
	<AskButton {app} show={!github && !message} />
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (the keys of the rows, which are buttons) -->
<div
	class="view"
	bind:this={root}
	bind:clientWidth={width}
	onkeydown={(e) => {
		// Issues has rows and keys of its own.
		if (!github) list.keydown(e);
	}}
	data-testid="work-view"
	style:--tree-inset="{app.inspector.sheetHeight}px"
>
	{#if phone}
		<div class="line">
			{@render segments()}
			<span class="choice">{@render choice()}</span>
		</div>
		<div class="day">{@render asOf()}<AskButton {app} show={!github && !message} /></div>
	{/if}
	<div
		class="panel"
		id="work-panel"
		role={phone ? 'tabpanel' : undefined}
		aria-labelledby={phone ? `work-tab-${w.segment}` : undefined}
	>
		{#if github}
			{#if issues.module}
				{@const Issues = issues.module.default}
				{#key `${github.account} ${github.owner}/${github.repo}`}
					<Issues
						{app}
						location={github}
						plan={w.plan}
						{phone}
						{active}
						{ondetails}
						setBar={partBar}
					/>
				{/key}
			{:else if issues.failed}
				<ViewFailed lazy={issues} reload={() => app.reloadPage()} testid="issues-failed" />
			{:else}
				<p class="message" role="status">{S.loadingIssues}</p>
			{/if}
		{:else if active}
			{#if app.run?.outdated && !message}<p class="outdated" role="status">{S.lastGood}</p>{/if}
			{#if message}
				<p class="message" role="status">{message}</p>
			{:else if w.segment === 'mine' && !w.person}
				<ul class="choose" aria-label={S.choosePerson}>
					{#each w.people as p (p.id)}
						<li>
							<button type="button" onclick={() => w.setPerson(p.id)}
								><Avatar person={p} />{p.name}</button
							>
						</li>
					{/each}
				</ul>
			{:else}
				<WorkGroups
					groups={w.groups}
					{columns}
					{swipe}
					movable={!app.readOnly}
					idOf={(i) => i.task}
					titleOf={(i) => ({ name: i.name, path: i.path.join(' › ') })}
					takes={(i, to) => percentFor(to as BoardColumn, i) !== null}
					onmove={(i, to) => void w.move(i, to as BoardColumn)}
					isShut={(g) => w.isShut(g)}
					toggle={(g) => w.toggle(g)}
				>
					{#snippet row(item, handle)}
						<WorkRow {w} {item} readOnly={app.readOnly} {ondetails} {...handle} />
					{/snippet}
				</WorkGroups>
				{#if columns && !app.readOnly}<p class="keys">{phone ? S.hold : S.keys}</p>{/if}
			{/if}
		{/if}
	</div>
</div>

<style>
	.view,
	.panel {
		position: relative;
		display: flex;
		flex-direction: column;
		block-size: 100%;
		min-block-size: 0;
	}
	.panel {
		flex: 1 1 0;
	}
	.line {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-3) var(--space-2);
	}
	.line > :global(:first-child) {
		flex: none;
	}
	.choice {
		display: flex;
		flex: 1 1 0;
		justify-content: flex-end;
		min-inline-size: 0;
	}
	.day {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: 0 var(--space-3) var(--space-2) var(--space-4);
		border-block-end: 1px solid var(--color-gantt-border);
	}
	.day .asof {
		flex: 0 1 auto;
		margin: 0;
		text-align: start;
	}
	.whose {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-inline-size: 0;
		block-size: var(--gantt-chip-height, 2rem);
		padding-inline: 8px 26px;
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
	.asof {
		flex: none;
		margin: 0 0 0 auto;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: 1.35;
		text-align: end;
	}
	.message {
		margin: 0;
		padding: var(--space-6) var(--gutter);
		color: var(--color-text-muted);
		text-align: center;
	}
	.outdated {
		flex: none;
		margin: 0;
		padding: var(--space-2) var(--space-4);
		border-block-end: 1px solid var(--color-gantt-border);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.keys {
		flex: none;
		margin: 0;
		padding: 0 var(--space-4) var(--space-3);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.choose {
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	.choose button {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		inline-size: 100%;
		min-block-size: 48px;
		padding-inline: var(--space-4);
		border: 0;
		border-block-end: 1px solid var(--color-gantt-border);
		background: none;
		color: var(--color-text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.choose button:hover {
		background: var(--color-row-hover);
	}
	.choose button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
	}
	@media (pointer: coarse) {
		.whose {
			min-block-size: var(--size-tap);
		}
	}
</style>
