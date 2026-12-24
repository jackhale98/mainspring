<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Costs view (ADR-0030; release 11): the plan's totals, then what they are made of, by task, account,
	person or month, for the scenario on screen. With a baseline that has costs, the budget and the variance
	beside it. Every amount is the engine's (lib/costs/view.ts); a press on a task or a person opens its
	details. A desktop and a tablet have it from the bar; a phone from the plan's menu and from Settings, with
	one row of head: Back to where it was and the choices. Narrow (a phone, Split), "Budget from" stands with
	the totals, and a row keeps one amount and says the rest under its name.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { budgetOf } from '../../lib/costs/budget';
	import { isLarge, moneyFormat } from '../../lib/costs/money';
	import {
		accountRows,
		columnsOf,
		personRows,
		taskRows,
		tilesOf,
		type CostsRow,
		type TableShape,
	} from '../../lib/costs/table';
	import {
		accountLines,
		collapseKey,
		monthNames,
		personLines,
		taskLines,
		totalsOf,
	} from '../../lib/costs/view';
	import { shownScenario } from '../../lib/schedule/finish';
	import type { AppState } from '../../lib/state/app.svelte';
	import { COSTS_BY, costsView, type CostsBy } from '../../lib/state/costs-view.svelte';
	import { costsViewStrings as S } from '../../lib/strings-costs-view';
	import { costsState } from '../../lib/tjp/edit/costs-read';
	import Icon from '../Icon.svelte';
	import SegmentTabs from '../people/SegmentTabs.svelte';
	import Select from '../ui/Select.svelte';
	import CostsSummary from './CostsSummary.svelte';
	import CostsTable from './CostsTable.svelte';
	import { textRead } from './read.svelte';

	interface Props {
		app: AppState;
		/** A phone: Back, and the choices as segments. */
		phone: boolean;
		/** Opens the details of what is selected. */
		ondetails: () => void;
	}
	let { app, phone, ondetails }: Props = $props();
	const uid = $props.id();

	const result = $derived(app.run?.lastGood?.result ?? null);
	const costs = $derived(result?.costs ?? null);
	const scenario = $derived(result ? shownScenario(result) : null);
	const totals = $derived(costs && scenario !== null ? totalsOf(costs, scenario) : null);
	const scenarioName = $derived(
		(result?.project?.scenarios.filter((s) => s.active).length ?? 0) > 1
			? app.scenarios.nameOf(scenario)
			: null,
	);

	const priced = $derived(
		app.scenarios.baselines.filter((b) => b.tasks.some((t) => t.cost !== undefined)),
	);
	const baseline = $derived(costsView.budgetOn(priced, app.scenarios.reference));
	const budget = $derived(
		baseline && result && scenario !== null ? budgetOf(baseline, result, scenario) : null,
	);

	$effect.pre(() => costsView.forPlan(app.planKey));

	const status = $derived(app.run?.status);
	const stuck = $derived(status === 'errors' || status === 'failed');
	const said = textRead(
		() => app,
		() => app.planKey,
		(ws, index) => costsState(ws, index).on,
	);
	// Costs were turned off, or the plan has none: there is no view to stay on. Just turned on, the text
	// says so a run before the result does, and the view waits for it.
	const none = $derived(
		!!app.run && !costs && (status === 'ok' || (said.value === false && (!!result || stuck))),
	);
	$effect(() => {
		if (none) app.shell?.showView?.('gantt');
	});

	let section: HTMLElement | undefined = $state();
	/** The choices have the focus where the button that had it is gone. */
	const toChoices = (): void =>
		section?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
	$effect(() => {
		if (!costsView.focus || !section) return;
		costsView.focus = false;
		void tick().then(() => {
			// A sheet it was asked from holds the focus until it has closed, and gives it back to its opener.
			const sheet = document.querySelector('dialog:modal');
			if (sheet) sheet.addEventListener('close', () => void tick().then(toChoices), { once: true });
			else toChoices();
		});
	});
	async function back(): Promise<void> {
		const to = costsView.from;
		app.phoneTab = to;
		await tick();
		document.getElementById(`tab-${to}`)?.focus();
	}

	let width = $state(0);
	let height = $state(0);
	let scrolled = $state(0);
	let above = $state(0);
	let scroller: HTMLDivElement | undefined = $state();
	const narrow = $derived(phone || (width > 0 && width < 640));
	const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
	const by = $derived(costsView.by);
	const twoLines = $derived(narrow && by !== 'months');
	const rowHeight = $derived(twoLines ? 52 : coarse ? 44 : 34);
	// Another table starts at its top.
	$effect(() => {
		void costsView.by;
		untrack(() => {
			if (scroller) scroller.scrollTo(0, 0);
			scrolled = 0;
		});
	});

	const tasks = $derived(
		result && scenario !== null && by === 'tasks'
			? taskLines(result, scenario, app.collapsed, budget)
			: [],
	);
	const accounts = $derived(
		costs && scenario !== null && (by === 'accounts' || by === 'months')
			? accountLines(costs, scenario, costsView.closed)
			: [],
	);
	const people = $derived(
		result && scenario !== null && by === 'people' ? personLines(result, scenario) : [],
	);
	const months = $derived(
		costs && result?.project && by === 'months'
			? monthNames(costs.months, result.project.start, result.project.timezone)
			: [],
	);

	/** Whole units where the plan's amounts are large. */
	const large = $derived(!!totals && isLarge([totals.total, totals.revenue, totals.actual]));
	const money = $derived(moneyFormat(costs?.currency ?? '', large));
	const shape = $derived<TableShape>({
		narrow,
		revenue: !!totals && totals.revenue !== 0,
		budget: !!budget,
	});
	const columns = $derived(columnsOf(by, shape, months));
	const rows = $derived.by((): readonly CostsRow[] => {
		if (by === 'tasks') return taskRows(tasks, money, shape);
		if (by === 'people') return personRows(people, money, narrow);
		return accountRows(accounts, money, by, narrow);
	});
	const tiles = $derived(totals ? tilesOf(totals, budget?.total ?? null, money) : []);

	const without = $derived(
		(scenario !== null ? costs?.scenarios[scenario]?.withoutAccount : null) ?? [],
	);
	function openTask(id: string): void {
		app.selection.selectTask(id, 'visual');
		ondetails();
	}
	function openPerson(id: string): void {
		app.selection.selectResource(id, 'visual');
		ondetails();
	}
	const selected = $derived.by(() => {
		const s = app.selection.current;
		if (by === 'tasks') return s?.kind === 'task' ? s.id : null;
		return by === 'people' && s?.kind === 'resource' ? s.id : null;
	});
	const toggle = (id: string): void =>
		by === 'tasks' ? app.toggleNode(collapseKey(id)) : costsView.toggle(id);

	const items = COSTS_BY.map((id) => ({ id, label: S.view[id] }));
	const head = $derived(
		by === 'tasks' ? S.view.task : by === 'people' ? S.view.person : S.view.account,
	);
	const empty = $derived(
		by === 'people' ? S.view.noPeople : by === 'tasks' ? S.view.noTasks : null,
	);
</script>

{#snippet choices()}
	<SegmentTabs
		{items}
		value={by}
		onchange={(v: CostsBy) => (costsView.by = v)}
		label={S.view.by}
		prefix="{uid}-by"
		kind="radios"
		variant={phone ? 'block' : 'pill'}
	/>
{/snippet}

{#snippet budgetChoice()}
	{#if priced.length > 0}
		<span class="from" class:alone={narrow}>
			<label for="{uid}-budget">{S.view.budgetFrom}</label>
			<Select
				id="{uid}-budget"
				variant="pill"
				data-testid="costs-budget"
				value={baseline?.id ?? 'none'}
				onchange={(v) => void (costsView.budget = v)}
			>
				<option value="none" selected={!baseline}>{S.view.noBudget}</option>
				{#each priced as b (b.id)}
					<option value={b.id} selected={baseline?.id === b.id}>{b.name}</option>
				{/each}
			</Select>
		</span>
	{/if}
{/snippet}

<section class="costs" aria-labelledby="{uid}-title" data-testid="costs-view" bind:this={section}>
	<div class="bar">
		{#if phone}
			<button type="button" class="back" data-testid="costs-back" onclick={back}>
				<Icon name="chevronLeft" size={18} /><span class="sr-only">{S.view.back}</span>
			</button>
			<h2 id="{uid}-title" class="sr-only">{S.title}</h2>
			{@render choices()}
		{:else}
			<h2 id="{uid}-title">{S.title}</h2>
			{@render choices()}
			{#if !narrow}
				<span class="space"></span>
				{@render budgetChoice()}
			{/if}
		{/if}
	</div>

	<div
		class="scroller"
		bind:this={scroller}
		bind:clientWidth={width}
		bind:clientHeight={height}
		onscroll={(e) => (scrolled = e.currentTarget.scrollTop)}
	>
		<div class="above" bind:offsetHeight={above}>
			{#if !totals}
				<p class="note" role="status">{stuck ? S.view.stuck : S.view.waiting}</p>
			{:else}
				{#if app.run?.status === 'errors'}
					<p class="note" role="status">{S.view.outdated}</p>
				{/if}
				{#if scenarioName !== null}
					<p class="note">{S.view.scenario(scenarioName)}</p>
				{/if}
				<CostsSummary
					{app}
					{tiles}
					{without}
					onopen={openTask}
					ongiven={toChoices}
					from={narrow ? budgetChoice : undefined}
				/>
			{/if}
		</div>
		{#if totals}
			{#if rows.length === 0 && empty}
				<p class="note empty">{empty}</p>
			{:else}
				<CostsTable
					label="{S.title}: {S.view[by]}"
					{head}
					{columns}
					{rows}
					tree={by !== 'people'}
					{rowHeight}
					viewport={height}
					scrolled={Math.max(0, scrolled - above)}
					{selected}
					onopen={by === 'tasks' ? openTask : by === 'people' ? openPerson : undefined}
					ontoggle={toggle}
					onreveal={(top) => scroller?.scrollTo(scroller.scrollLeft, top + above)}
				/>
			{/if}
		{/if}
	</div>
</section>

<style>
	.costs {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		min-block-size: 0;
		min-inline-size: 0;
		block-size: 100%;
		background: var(--color-surface);
	}
	.bar {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-inline-size: 0;
		padding: 7px 14px;
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-md);
		font-weight: 600;
	}
	.space {
		flex: 1;
	}
	.from {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
		margin-inline-start: auto;
	}
	/* With the totals: a small line of its own. */
	.from.alone {
		display: flex;
		margin: 0;
		padding: 0 var(--space-4) var(--space-3);
	}
	.from label {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		white-space: nowrap;
	}
	.from :global(select) {
		max-inline-size: 12rem;
		min-inline-size: 0;
		text-overflow: ellipsis;
	}
	:global([data-layout='phone']) .bar {
		gap: var(--space-1);
		padding: var(--space-2);
	}
	.back {
		display: inline-grid;
		place-items: center;
		flex: none;
		inline-size: var(--size-tap);
		block-size: var(--size-tap);
		margin-inline-start: calc(-1 * var(--space-2));
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-text);
		cursor: pointer;
	}
	/* One scroller both ways: what stands above the table stays put when the months move sideways. */
	.scroller {
		flex: 1 1 0;
		min-block-size: 0;
		overflow: auto;
		overscroll-behavior: contain;
		container-type: inline-size;
	}
	.above {
		position: sticky;
		inset-inline-start: 0;
		box-sizing: border-box;
		inline-size: 100cqi;
		display: flow-root;
	}
	.note {
		margin: 0;
		padding: var(--space-2) var(--space-4) 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.empty {
		padding-block: var(--space-4);
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
