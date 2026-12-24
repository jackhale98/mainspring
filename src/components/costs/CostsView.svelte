<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Costs view (ADR-0030; release 11): the plan's totals, then what they are made of, by task, account,
	person or month, for the scenario on screen. With a baseline that has costs, the budget and the variance
	beside it. Every amount is the engine's (lib/costs/view.ts); a press on a task or a person opens its
	details. A desktop and a tablet have it from the bar; a phone from the plan's menu and from Settings, with
	Back to where it was. Narrow (a phone, Split), a row keeps one amount and says the rest under its name.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { budgetOf } from '../../lib/costs/budget';
	import { isLarge, moneyFormat } from '../../lib/costs/money';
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
	import { costEdit } from '../../lib/state/costs-actions';
	import { COSTS_BY, costsView, type CostsBy } from '../../lib/state/costs-view.svelte';
	import { costsViewStrings as S } from '../../lib/strings-costs-view';
	import { giveAccounts } from '../../lib/tjp/edit/costs-read';
	import Icon from '../Icon.svelte';
	import SegmentTabs from '../people/SegmentTabs.svelte';
	import Select from '../ui/Select.svelte';
	import CostsTable from './CostsTable.svelte';
	import { textRead } from './read.svelte';
	import type { CostsRow } from './table';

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

	// Costs were turned off, or the plan has none: there is no view to stay on.
	$effect(() => {
		if (result && !result.costs) app.shell?.showView?.('gantt');
	});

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
	const withRevenue = $derived(!!totals && totals.revenue !== 0);

	const columns = $derived.by((): readonly string[] => {
		const V = S.view;
		if (by === 'months') return [...months, V.total];
		if (narrow) return [V.atCompletion];
		const base = [V.actual, V.remaining, V.atCompletion];
		if (by !== 'tasks') return base;
		return [
			...base,
			...(withRevenue ? [V.revenue, V.balance] : []),
			...(budget ? [V.budget, V.variance] : []),
		];
	});

	const pair = (name: string, amount: string): string => `${name} ${amount}`;
	const rows = $derived.by((): readonly CostsRow[] => {
		const V = S.view;
		if (by === 'tasks') {
			return tasks.map((t): CostsRow => {
				const variance = t.variance === null ? '' : money.signed(t.variance);
				const kept = t.budget === null ? '' : money(t.budget);
				const over = (t.variance ?? 0) > 0.005;
				const amounts = narrow
					? [money(t.total)]
					: [
							money(t.actual),
							money(t.remaining),
							money(t.total),
							...(withRevenue ? [money(t.revenue), money(t.balance)] : []),
							...(budget ? [kept, variance] : []),
						];
				const sub = budget
					? t.budget === null
						? pair(V.actual, money(t.actual))
						: `${pair(V.budget, kept)} · ${pair(V.variance, variance)}`
					: `${pair(V.actual, money(t.actual))} · ${
							t.revenue !== 0
								? pair(V.revenue, money(t.revenue))
								: pair(V.remaining, money(t.remaining))
						}`;
				return {
					id: t.id,
					name: t.name,
					level: t.level,
					expandable: t.expandable,
					expanded: t.expanded,
					fixed: t.since === 'removed',
					...(t.since ? { tag: t.since === 'added' ? V.added : V.removed } : {}),
					...(narrow ? { sub } : {}),
					...(!narrow && budget && over ? { over: amounts.length - 1 } : {}),
					cells: amounts,
				};
			});
		}
		const three = (x: { actual: number; remaining: number; total: number }) =>
			narrow ? [money(x.total)] : [money(x.actual), money(x.remaining), money(x.total)];
		const both = (x: { actual: number; remaining: number }) =>
			narrow
				? { sub: `${pair(V.actual, money(x.actual))} · ${pair(V.remaining, money(x.remaining))}` }
				: {};
		if (by === 'people') {
			return people.map((p) => ({ id: p.id, name: p.name, cells: three(p), ...both(p) }));
		}
		return accounts.map((a) => ({
			id: a.id,
			name: a.name,
			level: a.level,
			expandable: a.expandable,
			expanded: a.expanded,
			...(by === 'months'
				? { cells: [...a.byMonth.map((n) => money(n)), money(a.total)] }
				: { cells: three(a), ...both(a) }),
		}));
	});

	const tiles = $derived.by(() => {
		if (!totals) return [];
		const V = S.view;
		const t: { name: string; value: string; over?: boolean }[] = [
			{ name: V.actual, value: money(totals.actual) },
			{ name: V.remaining, value: money(totals.remaining) },
			{ name: V.atCompletion, value: money(totals.total) },
			{ name: V.revenue, value: money(totals.revenue) },
			{
				name: V.balance,
				value: money(totals.balance),
				over: totals.balance < -0.005 && withRevenue,
			},
		];
		if (budget) {
			t.push(
				{ name: V.budget, value: money(budget.total.budget) },
				{
					name: V.variance,
					value: money.signed(budget.total.variance),
					over: budget.total.variance > 0.005,
				},
			);
		}
		return t;
	});

	const without = $derived(
		(scenario !== null ? costs?.scenarios[scenario]?.withoutAccount : null) ?? [],
	);
	const giving = textRead(
		() => app,
		() => `${app.planKey} ${without.join(' ')}`,
		(ws, index) => (without.length > 0 ? { intent: giveAccounts(ws, index, without) } : null),
	);
	const names = $derived(new Map(result?.tasks.map((t) => [t.id, t.name])));
	let listed = $state(false);
	let busy = $state(false);
	async function give(): Promise<void> {
		const intent = giving.value?.intent;
		if (!intent || busy) return;
		busy = true;
		await costEdit(app, intent, S.edit.given(without.length));
		busy = false;
	}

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
		<span class="from">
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

<section class="costs" aria-labelledby="{uid}-title" data-testid="costs-view">
	<div class="bar">
		{#if phone}
			<div class="head">
				<button
					type="button"
					class="back"
					data-testid="costs-back"
					onclick={() => (app.phoneTab = costsView.from)}
				>
					<Icon name="chevronLeft" size={18} /><span class="sr-only">{S.view.back}</span>
				</button>
				<h2 id="{uid}-title">{S.title}</h2>
				{@render budgetChoice()}
			</div>
			{@render choices()}
		{:else}
			<h2 id="{uid}-title">{S.title}</h2>
			{@render choices()}
			<span class="space"></span>
			{@render budgetChoice()}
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
				<p class="note" role="status">{S.view.waiting}</p>
			{:else}
				{#if app.run?.status === 'errors'}
					<p class="note" role="status">{S.view.outdated}</p>
				{/if}
				{#if scenarioName !== null}
					<p class="note">{S.view.scenario(scenarioName)}</p>
				{/if}
				<dl class="totals" aria-label={S.view.totals} data-testid="costs-totals">
					{#each tiles as tile (tile.name)}
						<div>
							<dt>{tile.name}</dt>
							<dd class:over={tile.over}>{tile.value}</dd>
						</div>
					{/each}
				</dl>
				{#if without.length > 0}
					<div class="without" data-testid="costs-without">
						<div class="said">
							<p>
								<strong>{S.view.without(without.length)}.</strong>
								{S.view.withoutNote}
							</p>
							{#if giving.value && !giving.value.intent}
								<p class="note">{S.view.textOnly}</p>
							{/if}
						</div>
						<div class="acts">
							<button
								type="button"
								class="plain"
								aria-expanded={listed}
								onclick={() => (listed = !listed)}>{S.view.showTasks}</button
							>
							{#if giving.value?.intent}
								<button
									type="button"
									class="act"
									data-testid="costs-give"
									disabled={app.readOnly || busy}
									onclick={give}>{S.view.give(without.length)}</button
								>
							{/if}
						</div>
						{#if listed}
							<ul>
								{#each without.slice(0, 50) as id (id)}
									<li>
										<button type="button" class="plain" onclick={() => openTask(id)}
											>{names.get(id) ?? id}</button
										>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				{/if}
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
	.head {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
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
		flex-direction: column;
		align-items: stretch;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
	}
	.back {
		display: inline-grid;
		place-items: center;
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
	.totals {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3) var(--space-8);
		margin: 0;
		padding: var(--space-4);
	}
	.totals div {
		display: grid;
		gap: 2px;
	}
	dt {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	dd {
		margin: 0;
		font-size: var(--text-lg);
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		white-space: nowrap;
	}
	dd.over {
		color: var(--color-ruby-ink);
	}
	@container (max-width: 639px) {
		.totals {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: var(--space-3) var(--space-2);
			padding: var(--space-3) var(--space-4);
		}
		dd {
			font-size: var(--text-md);
		}
	}
	.without {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-4);
		margin: 0 var(--space-4) var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
	}
	.said {
		flex: 1 1 16rem;
	}
	.said p {
		margin: 0;
	}
	.said .note {
		padding: 0;
	}
	.acts {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-inline-start: auto;
	}
	ul {
		flex: 1 1 100%;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		max-block-size: 12rem;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	.plain,
	.act {
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		font: inherit;
		text-align: center;
		cursor: pointer;
	}
	.plain {
		background: none;
		color: var(--color-accent);
		text-decoration: underline;
	}
	ul .plain {
		padding-inline: var(--space-1);
		text-align: start;
	}
	.act {
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.act:disabled {
		opacity: 0.5;
		cursor: default;
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.plain,
		.act {
			min-block-size: var(--size-tap);
		}
	}
</style>
