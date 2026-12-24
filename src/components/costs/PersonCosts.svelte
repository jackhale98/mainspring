<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The costs of a person in their details (ADR-0030), only while costs are on: the rate per day, their own or
	the one that reaches them and from where, and what the engine says they cost. A chunk of its own.
-->
<script lang="ts">
	import { isLarge, moneyFormat, parseAmount, typedForm } from '../../lib/costs/money';
	import { shownScenario } from '../../lib/schedule/finish';
	import type { AppState } from '../../lib/state/app.svelte';
	import { costEdit } from '../../lib/state/costs-actions';
	import { costsViewStrings as S } from '../../lib/strings-costs-view';
	import { personRate } from '../../lib/tjp/edit/costs-read';
	import type { ResourceId, SourceRange } from '../../lib/tjp/index';
	import CommitInput from '../inspector/CommitInput.svelte';
	import Field from '../inspector/Field.svelte';
	import { textRead } from './read.svelte';

	interface Props {
		app: AppState;
		person: ResourceId;
		/** Their declaration is for the text only. */
		locked: boolean;
		onshow: (at: SourceRange) => void;
	}
	let { app, person, locked, onshow }: Props = $props();

	const read = textRead(
		() => app,
		() => `${app.planKey} ${person}`,
		(ws, index) => personRate(ws, index, person),
	);
	const rate = $derived(read.value);
	const sym = $derived(app.index?.resources.get(person) ?? null);
	const name = $derived(sym?.name ?? person);
	const currency = $derived(app.run?.lastGood?.result.costs?.currency ?? '');
	const cost = $derived.by(() => {
		const result = app.run?.lastGood?.result;
		const scenario = result && shownScenario(result);
		return scenario == null ? null : (result?.costs?.scenarios[scenario]?.people[person] ?? null);
	});
	const money = $derived(moneyFormat(currency, !!cost && isLarge([cost.total, cost.toDate])));
	const exact = (amount: string): string => {
		const n = Number(amount);
		return moneyFormat(currency, Number.isInteger(n))(n);
	};

	let wrong = $state(false);
	const hint = $derived.by((): string | null => {
		if (!rate) return null;
		if (wrong) return S.details.badAmount(typedForm('450'));
		if (rate.lock) return S.lock[rate.lock];
		if (rate.own !== null) return null;
		const up = rate.inherited;
		if (!up) return S.details.rateNone;
		return up.from === null
			? S.details.ratePlan(exact(up.amount))
			: S.details.rateFrom(exact(up.amount), app.index?.resources.get(up.from)?.name ?? up.from);
	});

	async function setRate(typed: string): Promise<boolean> {
		wrong = false;
		const text = typed.trim();
		const amount = text === '' ? null : parseAmount(text, currency);
		if (text !== '' && amount === null) {
			wrong = true;
			return false;
		}
		return amount === null
			? costEdit(
					app,
					{ type: 'removeResourceAttr', resource: person, attr: 'rate' },
					S.edit.personRateCleared(name),
				)
			: costEdit(
					app,
					{ type: 'setResourceAttr', resource: person, attr: 'rate', value: amount },
					S.edit.personRate(name, typedForm(amount)),
				);
	}
</script>

{#if rate}
	<div class="costs" data-testid="person-costs">
		<Field label={S.details.rate} {hint}>
			{#snippet children({ id, describedby })}
				<CommitInput
					{id}
					value={rate.own === null ? '' : typedForm(rate.own)}
					disabled={locked || app.readOnly || rate.lock !== null}
					{describedby}
					inputmode="decimal"
					oncommit={setRate}
					onkeydown={(e) => void (e.key === 'Escape' && (wrong = false))}
				/>
			{/snippet}
		</Field>
		{#if rate.lock && sym}
			<button type="button" class="link" onclick={() => onshow(sym.decl.header)}
				>{S.showInText}</button
			>
		{/if}
		{#if cost}
			<dl>
				<div>
					<dt>{S.details.atCompletion}</dt>
					<dd>{money(cost.total)}</dd>
				</div>
				<div>
					<dt>{S.details.actual}</dt>
					<dd>{money(cost.toDate)}</dd>
				</div>
			</dl>
		{/if}
	</div>
{/if}

<style>
	.costs {
		display: grid;
		gap: var(--space-2);
		justify-items: start;
		min-inline-size: 0;
	}
	.costs > :global(.field) {
		justify-self: stretch;
	}
	dl {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-6);
		margin: 0;
		font-size: var(--text-sm);
	}
	dl div {
		display: grid;
	}
	dt {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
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
