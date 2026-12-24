<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	"Costs" in the plan's settings (ADR-0030), in the row pattern of Baselines: closed it says "Off" or the
	default rate in the plan's currency. Off: the rate, the currency and "Turn on costs", with the two accounts
	to count where the plan has accounts and the text does not say. On: the rate, the currency, the way to the
	Costs view and "Turn off costs". Every press is one edit and one Undo. Where the text locks it, it says so
	and leads there. A chunk of its own, fetched with the settings.
	Over 400 lines: the form that turns costs on and the one that has them share their fields and styles.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { moneyFormat, parseAmount, typedForm } from '../../lib/costs/money';
	import { costEdit, openCosts } from '../../lib/state/costs-actions';
	import type { AppState } from '../../lib/state/app.svelte';
	import { costsViewStrings as S } from '../../lib/strings-costs-view';
	import { quoted } from '../../lib/tjp/edit/custom-text';
	import { costsState, leftOut } from '../../lib/tjp/edit/costs-read';
	import { isRefused, type EditIntent } from '../../lib/tjp/edit/types';
	import CommitInput from '../inspector/CommitInput.svelte';
	import DetailRow from '../inspector/DetailRow.svelte';
	import Select from '../ui/Select.svelte';
	import { textRead } from './read.svelte';

	interface Props {
		app: AppState;
		/** Settings beside the view, or a phone's sheet. */
		place: 'panel' | 'sheet';
		open: boolean;
		onopen: (open: boolean) => void;
		/** Opens the text at a range. */
		onshow: (at: { file: string; from: number; to: number }) => void;
	}
	let { app, place, open, onopen, onshow }: Props = $props();
	const uid = $props.id();

	const read = textRead(
		() => app,
		() => app.planKey,
		(ws, index) => ({
			costs: costsState(ws, index),
			left: leftOut(ws, index).map((id) => index.tasks.get(id)?.name ?? id),
			header: index.project?.decl.header ?? null,
		}),
	);
	const costing = $derived(read.value?.costs ?? null);
	const currency = $derived(costing?.currency.name ?? 'EUR');
	const value = $derived.by(() => {
		if (!costing) return '';
		if (!costing.on) return S.off;
		const amount = costing.rate.amount;
		if (amount === null) return currency;
		const n = Number(amount);
		return S.perDay(moneyFormat(currency, Number.isInteger(n))(n));
	});
	const example = typedForm('450');

	/** Every currency this browser knows, for the field's suggestions. */
	const currencies: readonly string[] = (() => {
		try {
			return Intl.supportedValuesOf('currency');
		} catch {
			return [];
		}
	})();

	// What is typed before "Turn on costs"; null until something is.
	let typedRate = $state<string | null>(null);
	let typedCurrency = $state<string | null>(null);
	let cost = $state('');
	let revenue = $state('');
	let fresh = $state(false);
	let problem = $state<{ at: 'rate' | 'currency' | 'accounts'; text: string } | null>(null);
	let busy = $state(false);
	// Another plan: nothing typed for the last one stays.
	$effect(() => {
		void app.planKey;
		untrack(() => {
			typedRate = typedCurrency = null;
			cost = revenue = '';
			fresh = false;
			problem = null;
		});
	});

	const rateText = $derived(
		typedRate ?? (costing?.rate.amount == null ? '' : typedForm(costing.rate.amount)),
	);
	const currencyText = $derived(typedCurrency ?? currency);
	const tops = $derived(
		(costing?.accounts ?? []).filter((a) => a.parent === null && !a.people).map((a) => a),
	);

	async function turnOn(): Promise<void> {
		if (!costing || busy) return;
		problem = null;
		const typed = rateText.trim();
		const rate = typed === '' ? null : parseAmount(typed, currencyText);
		if (typed !== '' && rate === null) {
			problem = { at: 'rate', text: S.setting.badRate(example) };
			return;
		}
		const name = currencyText.trim();
		if (name === '') {
			problem = { at: 'currency', text: S.setting.badCurrency };
			return;
		}
		if (costing.choose && !fresh && (cost === '' || revenue === '' || cost === revenue)) {
			problem = { at: 'accounts', text: S.setting.needPick };
			return;
		}
		busy = true;
		await turn(
			{
				type: 'setUpCosts',
				// A rate that only the text can change is left as it is.
				rate: costing.rate.lock ? null : rate,
				currency: name,
				...(costing.choose ? { accounts: fresh ? 'new' : { cost, revenue } } : {}),
			},
			S.edit.on,
		);
		busy = false;
	}

	// Turned on or off, the button that was pressed goes: the row has the focus then.
	let turned = false;
	let part: HTMLDivElement | undefined = $state();
	const isOn = $derived(costing?.on);
	$effect(() => {
		void isOn;
		if (!turned) return;
		turned = false;
		const row = part?.closest('details');
		void tick().then(() => {
			const at = document.activeElement;
			if (!at || at === document.body || row?.contains(at)) row?.querySelector('summary')?.focus();
		});
	});
	async function turn(intent: EditIntent, name: string): Promise<void> {
		turned = true;
		if (!(await costEdit(app, intent, name))) turned = false;
	}

	let wrong = $state<string | null>(null);
	const onkeydown = (e: KeyboardEvent): void => void (e.key === 'Escape' && (wrong = null));
	async function setRate(typed: string): Promise<boolean> {
		wrong = null;
		const t = typed.trim();
		const rate = t === '' ? null : parseAmount(t, currency);
		if (t !== '' && rate === null) {
			wrong = S.setting.badRate(example);
			return false;
		}
		const label = rate === null ? S.edit.rateCleared : S.edit.rate(typedForm(rate));
		return costEdit(app, { type: 'setDefaultRate', rate }, label);
	}
	async function setCurrency(typed: string): Promise<boolean> {
		wrong = null;
		const name = typed.trim();
		const written = name === '' ? null : quoted(name, []);
		if (written === null || isRefused(written)) {
			wrong = S.setting.badCurrency;
			return false;
		}
		return costEdit(
			app,
			{ type: 'setProjectAttr', attr: 'currency', value: written },
			S.edit.currency(name),
		);
	}
	const off = $derived(app.readOnly || busy);
</script>

{#snippet showText()}
	{#if read.value?.header}
		<button type="button" class="link" onclick={() => onshow(read.value!.header!)}
			>{S.showInText}</button
		>
	{/if}
{/snippet}

{#snippet said(at: 'rate' | 'currency' | 'accounts')}
	{#if problem?.at === at}<p class="wrong" role="alert">{problem.text}</p>{/if}
{/snippet}

<DetailRow
	setting={place === 'panel'}
	name="costs"
	label={S.title}
	{value}
	muted={!costing?.on}
	fields
	{open}
	{onopen}
>
	<div class="costs" data-testid="costs-setting" bind:this={part}>
		{#if !costing}
			<p class="note" role="status">{S.view.waiting}</p>
		{:else if !costing.on}
			<!-- What is said about a field goes as soon as it is typed in again. -->
			<form
				oninput={() => (problem = null)}
				onsubmit={(e) => {
					e.preventDefault();
					void turnOn();
				}}
				novalidate
			>
				{#if costing.lock}
					<p class="note">{S.setting.locked} {S.lock[costing.lock]}</p>
					{@render showText()}
				{:else}
					<div class="pair">
						<label for="{uid}-rate">{S.setting.rate}</label>
						<label for="{uid}-currency">{S.setting.currency}</label>
						<input
							id="{uid}-rate"
							class="amount"
							inputmode="decimal"
							autocomplete="off"
							value={rateText}
							oninput={(e) => (typedRate = e.currentTarget.value)}
							disabled={off || costing.rate.lock !== null}
							aria-describedby={costing.rate.lock ? `${uid}-ratelock` : undefined}
						/>
						<input
							id="{uid}-currency"
							autocomplete="off"
							autocapitalize="characters"
							spellcheck="false"
							list="{uid}-currencies"
							value={currencyText}
							oninput={(e) => (typedCurrency = e.currentTarget.value.toUpperCase())}
							disabled={off}
						/>
					</div>
					<datalist id="{uid}-currencies">
						{#each currencies as c (c)}<option value={c}></option>{/each}
					</datalist>
					{#if costing.rate.lock}
						<p class="note" id="{uid}-ratelock">{S.lock[costing.rate.lock]}</p>
					{/if}
					{@render said('rate')}
					{@render said('currency')}
					{#if costing.found}<p class="note">{S.setting.found}</p>{/if}
					{#if costing.choose}
						<fieldset>
							<legend>{S.setting.choose}</legend>
							<div class="pair">
								<label for="{uid}-cost">{S.setting.costAccount}</label>
								<label for="{uid}-revenue">{S.setting.revenueAccount}</label>
								<Select
									id="{uid}-cost"
									value={cost}
									disabled={off || fresh}
									onchange={(v) => void (cost = v)}
								>
									<option value="">{S.setting.pick}</option>
									{#each tops as a (a.id)}
										<option value={a.id} selected={cost === a.id}>{a.name}</option>
									{/each}
								</Select>
								<Select
									id="{uid}-revenue"
									value={revenue}
									disabled={off || fresh}
									onchange={(v) => void (revenue = v)}
								>
									<option value="">{S.setting.pick}</option>
									{#each tops as a (a.id)}
										<option value={a.id} selected={revenue === a.id}>{a.name}</option>
									{/each}
								</Select>
							</div>
							<label class="check">
								<input type="checkbox" bind:checked={fresh} disabled={off} />
								<span>{S.setting.newAccounts}</span>
							</label>
							{@render said('accounts')}
						</fieldset>
					{/if}
					{#if costing.rate.late}<p class="note">{S.setting.late}</p>{/if}
					<p class="note readers">{S.setting.readers}</p>
					<button type="submit" class="primary" data-testid="costs-on" disabled={off}
						>{S.setting.on}</button
					>
				{/if}
			</form>
		{:else}
			<div class="pair">
				<label for="{uid}-rate">{S.setting.rate}</label>
				<label for="{uid}-currency">{S.setting.currency}</label>
				<CommitInput
					id="{uid}-rate"
					value={costing.rate.amount === null ? '' : typedForm(costing.rate.amount)}
					disabled={off || costing.rate.lock !== null}
					inputmode="decimal"
					describedby={costing.rate.lock || costing.rate.late ? `${uid}-ratenote` : undefined}
					oncommit={setRate}
					{onkeydown}
				/>
				<CommitInput
					id="{uid}-currency"
					value={currency}
					disabled={off}
					list="{uid}-currencies"
					oncommit={setCurrency}
					{onkeydown}
				/>
			</div>
			<datalist id="{uid}-currencies">
				{#each currencies as c (c)}<option value={c}></option>{/each}
			</datalist>
			{#if costing.rate.lock}
				<p class="note" id="{uid}-ratenote">{S.lock[costing.rate.lock]}</p>
				{@render showText()}
			{:else if costing.rate.late}
				<p class="note" id="{uid}-ratenote">{S.setting.late}</p>
			{/if}
			{#if wrong}<p class="wrong" role="alert">{wrong}</p>{/if}
			{#if read.value && read.value.left.length > 0}
				<p class="note" data-testid="costs-leftout">{S.setting.leftOut(read.value.left)}</p>
			{/if}
			<button type="button" class="primary" data-testid="costs-open" onclick={() => openCosts(app)}
				>{S.setting.show}</button
			>
			{#if costing.lock}
				<p class="note">{S.setting.locked} {S.lock[costing.lock]}</p>
				{@render showText()}
			{:else}
				<div class="turnoff">
					<p class="note" id="{uid}-offnote">{S.setting.offNote}</p>
					<button
						type="button"
						data-testid="costs-off"
						disabled={off}
						aria-describedby="{uid}-offnote"
						onclick={() => void turn({ type: 'turnOffCosts' }, S.edit.off)}
						>{S.setting.offButton}</button
					>
				</div>
			{/if}
		{/if}
	</div>
</DetailRow>

<style>
	.costs,
	form,
	fieldset {
		display: grid;
		gap: var(--space-3);
		justify-items: start;
		min-inline-size: 0;
		font-size: var(--text-sm);
		line-height: var(--leading);
	}
	form {
		justify-self: stretch;
	}
	fieldset {
		justify-self: stretch;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-block-end: var(--space-2);
		padding: 0;
	}
	/* The two names over their two fields. */
	.pair {
		display: grid;
		grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
		gap: var(--space-1) var(--space-3);
		justify-self: stretch;
		align-items: end;
	}
	.pair :global(input),
	.pair :global(select) {
		min-inline-size: 0;
	}
	label {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		line-height: 1.35;
	}
	input:not([type='checkbox']) {
		box-sizing: border-box;
		inline-size: 100%;
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-control);
		color: var(--color-text);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.check input {
		flex: none;
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.note,
	.wrong {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.wrong {
		color: var(--color-ruby-ink);
	}
	.turnoff {
		display: grid;
		justify-self: stretch;
		justify-items: start;
		gap: var(--space-2);
		margin-block-start: var(--space-1);
		padding-block-start: var(--space-3);
		border-block-start: 1px solid var(--color-border);
	}
	button {
		min-block-size: var(--size-control);
		padding: var(--space-1) var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: center;
		cursor: pointer;
	}
	.primary {
		border-color: transparent;
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	.link {
		min-block-size: 24px;
		padding: 0 2px;
		border: 0;
		background: none;
		color: var(--color-accent);
		font-size: var(--text-xs);
		font-weight: 400;
		text-decoration: underline;
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	button:focus-visible,
	input:focus-visible,
	.check:has(input:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button,
		.check,
		input:not([type='checkbox']) {
			min-block-size: var(--size-tap);
		}
		input:not([type='checkbox']) {
			font-size: 16px;
		}
	}
</style>
