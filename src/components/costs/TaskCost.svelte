<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The costs of a task in its details (ADR-0030), only while costs are on. `part` "cost": what the engine
	says it costs (at completion and so far) and its account. `part` "charge": its fixed cost, or on a
	milestone its payment. A sheet has a row for each, the second offered until there is one; the side panel
	has both in its "Cost" section. Where only the text can say it, the value and the way there. A chunk of
	its own, with what the rows say (`keptCostRows`).
-->
<script module lang="ts">
	import { isLarge, moneyFormat } from '../../lib/costs/money';
	import type { RowFact } from '../../lib/inspector/rows';
	import { shownScenario } from '../../lib/schedule/finish';
	import type { AppState } from '../../lib/state/app.svelte';
	import { costsViewStrings as S } from '../../lib/strings-costs-view';
	import { costsState, taskCosts } from '../../lib/tjp/edit/costs-read';
	import type { TaskCosts, CostsState } from '../../lib/tjp/edit/costs-types';
	import type { TaskId } from '../../lib/tjp/index';

	export type CostKey = 'cost' | 'charge';

	interface Read {
		readonly costing: CostsState;
		readonly task: TaskCosts;
	}

	/** What the engine says a task costs and earns, in the scenario on screen. */
	function engineOf(app: AppState, task: TaskId) {
		const result = app.run?.lastGood?.result;
		const scenario = result && shownScenario(result);
		const amounts = scenario == null ? undefined : result?.costs?.scenarios[scenario]?.tasks[task];
		return { currency: result?.costs?.currency ?? '', amounts };
	}

	function money(currency: string, amounts: readonly number[]) {
		return moneyFormat(currency, isLarge(amounts));
	}

	/** What the plan's text says, kept while the index has not caught up with it. */
	export function keptRead(): (app: AppState, task: TaskId) => Read | null {
		let kept: { readonly of: string; readonly read: Read } | null = null;
		return (app, task) => {
			const index = app.index;
			const ws = app.workspace?.snapshot();
			const of = `${app.planKey} ${task}`;
			if (index && ws && index.version === ws.version) {
				const read = taskCosts(ws, index, task);
				if (read) kept = { of, read: { costing: costsState(ws, index), task: read } };
			}
			return kept?.of === of ? kept.read : null;
		};
	}

	const chargeText = (currency: string, t: TaskCosts): string | null => {
		if (!t.charge) return null;
		const n = Number(t.charge.amount);
		const amount = moneyFormat(currency, Number.isInteger(n))(n);
		if (t.chargeIs === 'payment' || (t.milestone && t.charge.when === 'onstart')) return amount;
		return S.details.amountPer(amount, S.details[t.charge.when]);
	};

	/** A milestone is paid, unless the text gives it a cost. */
	const isPayment = (t: TaskCosts): boolean =>
		t.milestone && (t.charge === null || t.chargeIs === 'payment');

	/** The two rows of a task's short details. */
	const rowRead = keptRead();
	export function costRows(app: AppState, task: TaskId): RowFact<CostKey>[] {
		const read = rowRead(app, task);
		if (!read) return [];
		const { currency, amounts } = engineOf(app, task);
		const total = amounts?.cost.total ?? 0;
		const charge = chargeText(currency, read.task);
		const paid = isPayment(read.task);
		return [
			{
				key: 'cost',
				label: S.details.row,
				value: money(currency, [total])(total),
				unset: false,
			},
			{
				key: 'charge',
				label: paid ? S.details.payment : S.details.fixed,
				value: charge ?? S.details.none,
				unset: charge === null,
			},
		];
	}
</script>

<script lang="ts">
	import { parseAmount, typedForm } from '../../lib/costs/money';
	import { costEdit } from '../../lib/state/costs-actions';
	import { accountChoices } from '../../lib/tjp/edit/costs-read';
	import type { SourceRange } from '../../lib/tjp/index';
	import CommitInput from '../inspector/CommitInput.svelte';
	import Field from '../inspector/Field.svelte';
	import Select from '../ui/Select.svelte';

	interface Props {
		app: AppState;
		task: TaskId;
		part: CostKey | 'all';
		onshow: (at: SourceRange) => void;
	}
	let { app, task, part, onshow }: Props = $props();
	const uid = $props.id();

	const reading = keptRead();
	const read = $derived(reading(app, task));
	const t = $derived(read?.task ?? null);
	const engine = $derived(engineOf(app, task));
	const amounts = $derived.by(() => {
		const a = engine.amounts;
		const cost = a?.cost.total ?? 0;
		const actual = a?.cost.toDate ?? 0;
		const revenue = a?.revenue.total ?? 0;
		const f = money(engine.currency, [cost, actual, revenue]);
		return [
			{ name: S.details.atCompletion, value: f(cost) },
			{ name: S.details.actual, value: f(actual) },
			...(revenue === 0 ? [] : [{ name: S.details.revenue, value: f(revenue) }]),
		];
	});

	const sym = $derived(app.index?.tasks.get(task) ?? null);
	const off = $derived(app.readOnly);
	const header = $derived(sym?.decl.header ?? null);
	const nameOf = (id: TaskId): string => app.index?.tasks.get(id)?.name ?? id;

	// --- Account
	const account = $derived.by(() => {
		const costing = read?.costing;
		if (!costing || !t) return null;
		const row = (id: string) => costing.accounts.find((a) => a.id === id);
		const names = (ids: readonly string[]): string =>
			ids.map((id) => row(id)?.name ?? id).join(', ');
		const current = t.account?.ids ?? [];
		const own = t.account && t.account.from === null && current.length === 1 ? current[0]! : '';
		const side = row(current[0] ?? '')?.side ?? null;
		const parent = (sym?.children.length ?? 0) > 0;
		// A payment stays one; a task with others in it stays on its side (one new account counts theirs too).
		const sides =
			t.charge && t.chargeIs === 'payment'
				? (['revenue'] as const)
				: parent
					? [side ?? 'cost']
					: (['cost', 'revenue'] as const);
		const groups = sides.map((s) => ({
			side: s,
			label: s === 'cost' ? S.setting.costAccount : S.setting.revenueAccount,
			list: accountChoices(costing, s),
		}));
		const above = t.inherited;
		const inherited = above?.ids.length
			? S.details.inherited(names(above.ids), nameOf(above.from ?? task))
			: S.details.none;
		return {
			own,
			inherited,
			groups,
			parent,
			shown: current.length === 0 ? S.details.none : names(current),
			counted: current.length > 0,
		};
	});

	let busy = $state(false);
	async function setAccount(to: string): Promise<void> {
		const name = read?.costing.accounts.find((a) => a.id === to)?.name;
		busy = true;
		await costEdit(
			app,
			{ type: 'setTaskAccount', task, account: to || null },
			name ? S.edit.account(nameOf(task), name) : S.edit.accountCleared(nameOf(task)),
		);
		busy = false;
	}

	// --- Fixed cost or payment
	const paid = $derived(!!t && isPayment(t));
	const perUnit = $derived(t?.charge?.when === 'perhour' || t?.charge?.when === 'perweek');
	const chargeLock = $derived(t?.lock ?? (perUnit ? 'unit' : null));
	let chosen = $state<'onstart' | 'onend' | 'perday' | null>(null);
	const when = $derived(
		t?.charge && t.charge.when !== 'perhour' && t.charge.when !== 'perweek'
			? t.charge.when
			: (chosen ?? (t?.milestone ? 'onstart' : 'onend')),
	);
	let wrong = $state(false);
	let sent: string | null = null;
	const example = typedForm('1200');

	function write(
		amount: string | null,
		at: 'onstart' | 'onend' | 'perday',
		label?: string,
	): Promise<boolean> {
		const name = nameOf(task);
		const shown = amount === null ? '' : typedForm(amount);
		sent = amount;
		return paid
			? costEdit(
					app,
					{ type: 'setPayment', task, amount },
					amount === null ? S.edit.paymentCleared(name) : S.edit.payment(name, shown),
				)
			: costEdit(
					app,
					{ type: 'setFixedCost', task, cost: amount === null ? null : { amount, when: at } },
					label ?? (amount === null ? S.edit.fixedCleared(name) : S.edit.fixed(name, shown)),
				);
	}
	async function setAmount(typed: string): Promise<boolean> {
		wrong = false;
		const text = typed.trim();
		const amount = text === '' ? null : parseAmount(text);
		if (text !== '' && amount === null) {
			wrong = true;
			return false;
		}
		return write(amount, when);
	}
	function setWhen(to: string): void {
		const at = to === 'onstart' || to === 'perday' ? to : 'onend';
		chosen = at;
		// The amount just typed counts too, while the index has not read it yet.
		const amount = t?.charge?.amount ?? sent;
		if (amount !== null) void write(amount, at, S.edit.charged(nameOf(task), S.details[at]));
	}
</script>

{#snippet locked(value: string | null, why: keyof typeof S.lock)}
	{#if value !== null}<p class="value">{value}</p>{/if}
	<p class="note">{S.lock[why]}</p>
	{#if header}
		<button type="button" class="link" onclick={() => onshow(header)}>{S.showInText}</button>
	{/if}
{/snippet}

<div class="cost" data-testid="task-cost" data-part={part}>
	{#if part !== 'charge'}
		<dl>
			{#each amounts as a (a.name)}
				<div>
					<dt>{a.name}</dt>
					<dd>{a.value}</dd>
				</div>
			{/each}
		</dl>
	{/if}
	{#if t && account && part !== 'charge'}
		{#if t.accountLock}
			<div class="block">
				<span class="name">{S.details.account}</span>
				{@render locked(account.shown, t.accountLock)}
			</div>
		{:else}
			<Field
				label={S.details.account}
				hint={!account.counted ? S.details.noAccount : account.parent ? S.details.subtasks : null}
			>
				{#snippet children({ id, describedby })}
					<Select
						{id}
						aria-describedby={describedby}
						disabled={off || busy}
						value={account.own}
						onchange={(v) => void setAccount(v)}
					>
						<option value="" selected={account.own === ''}>{account.inherited}</option>
						{#each account.groups as g (g.side)}
							{#if g.list.length > 0}
								<optgroup label={g.label}>
									{#each g.list as a (a.id)}
										<option value={a.id} selected={account.own === a.id}>{a.name}</option>
									{/each}
								</optgroup>
							{/if}
						{/each}
					</Select>
				{/snippet}
			</Field>
			{#if t.follow.length > 0}
				<p class="note">{S.details.follow(t.follow.map(nameOf))}</p>
			{/if}
		{/if}
	{/if}
	{#if t && part !== 'cost'}
		<!-- A sheet's row already names the amount and shows it. -->
		{@const inRow = part === 'charge'}
		{@const named = paid ? S.details.payment : S.details.fixed}
		{@const label = inRow ? S.details.amount : named}
		{#if chargeLock}
			<div class="block">
				{#if !inRow}<span class="name">{named}</span>{/if}
				{@render locked(
					inRow ? null : (chargeText(engine.currency, t) ?? S.details.none),
					chargeLock,
				)}
			</div>
		{:else}
			<div class="charge">
				<Field {label} id="{uid}-amount" hint={wrong ? S.details.badAmount(example) : null}>
					{#snippet children({ id, describedby })}
						<CommitInput
							{id}
							value={t.charge ? typedForm(t.charge.amount) : ''}
							disabled={off}
							{describedby}
							inputmode="decimal"
							oncommit={setAmount}
						/>
					{/snippet}
				</Field>
				{#if !paid && !t.milestone}
					<Field label={S.details.when}>
						{#snippet children({ id })}
							<Select {id} value={when} disabled={off} onchange={setWhen}>
								{#each ['onstart', 'onend', 'perday'] as const as w (w)}
									<option value={w} selected={when === w}>{S.details[w]}</option>
								{/each}
							</Select>
						{/snippet}
					</Field>
				{/if}
			</div>
		{/if}
	{/if}
</div>

<style>
	.cost {
		display: grid;
		gap: var(--space-3);
		min-inline-size: 0;
		font-size: var(--text-sm);
	}
	dl {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-6);
		margin: 0;
	}
	dl div {
		display: grid;
	}
	dt,
	.name {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}
	.charge {
		display: grid;
		gap: var(--space-3);
		min-inline-size: 0;
	}
	.block {
		display: grid;
		justify-items: start;
		gap: var(--space-1);
	}
	.value,
	.note {
		margin: 0;
	}
	.note {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.link {
		min-block-size: 24px;
		padding: 0 2px;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-xs);
		text-decoration: underline;
		cursor: pointer;
	}
	.link:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		.link {
			min-block-size: var(--size-tap);
		}
	}
</style>
