<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- The questions about one task (ADR-0024, "What the form asks"). Days worked are folded: nobody has to. -->
<script lang="ts">
	import { updatePageStrings as U } from '../../lib/strings-update-page';
	import { dayText, leftAt, problemsOf, type TaskForm } from '../../lib/updates/form';
	import { STATUSES, type Ask, type AskTask } from '../../lib/updates/types';

	interface Props {
		ask: Ask;
		task: AskTask;
		f: TaskForm;
		tried: boolean;
		onchange: (to: Partial<TaskForm>) => void;
	}
	let { ask, task, f, tried, onchange }: Props = $props();

	const uid = $props.id();
	const problems = $derived(tried ? problemsOf(ask, task, f) : []);
	const left = $derived(leftAt(task, f.progress));
	const ranges = $derived(f.days.length > 0 ? f.days : [['', ''] as const]);

	function setDay(i: number, which: 0 | 1, to: string): void {
		onchange({
			days: ranges.map((r, k) => (k !== i ? r : which === 0 ? [to, r[1]] : [r[0], to])),
		});
	}
</script>

<div class="questions">
	{#if task.milestone}
		<label class="check">
			<input
				type="checkbox"
				checked={f.progress === 100}
				onchange={(e) => onchange({ progress: e.currentTarget.checked ? 100 : 0 })}
			/>
			{U.done}
		</label>
	{:else}
		<div class="field">
			<div class="top">
				<label for="{uid}-progress">{U.progress}</label>
				<output for="{uid}-progress">{U.percent(f.progress)}</output>
			</div>
			<input
				id="{uid}-progress"
				type="range"
				min="0"
				max="100"
				step="5"
				value={f.progress}
				aria-valuetext={U.percent(f.progress)}
				oninput={(e) => onchange({ progress: e.currentTarget.valueAsNumber })}
			/>
		</div>
	{/if}

	<fieldset>
		<legend>{U.status}</legend>
		<div class="choices">
			{#each STATUSES as s (s)}
				<label class="check">
					<input
						type="radio"
						name="{uid}-status"
						value={s}
						checked={f.status === s}
						onchange={() => onchange({ status: s })}
					/>
					{U.statusOf[s]}
				</label>
			{/each}
		</div>
	</fieldset>

	{#if f.progress < 100 && task.effort && left !== null}
		<div class="field">
			<label for="{uid}-left">{U.left}</label>
			<div class="amount">
				<input
					id="{uid}-left"
					type="text"
					inputmode="decimal"
					autocomplete="off"
					value={f.left}
					placeholder={String(left)}
					aria-invalid={problems.includes('left')}
					aria-describedby="{uid}-left-hint"
					data-problem={problems.includes('left') ? '' : undefined}
					oninput={(e) => onchange({ left: e.currentTarget.value })}
				/>
				<span>{U.unit(task.effort.unit)}</span>
			</div>
			<p id="{uid}-left-hint" class:problem={problems.includes('left')}>
				{problems.includes('left') ? U.leftProblem : U.leftHint(left, task.effort.unit)}
			</p>
		</div>
	{:else if f.progress < 100 && !task.milestone}
		<div class="field">
			<label for="{uid}-end">{U.end}</label>
			<input
				id="{uid}-end"
				class="date"
				type="date"
				value={f.end || dayText(task.end)}
				aria-invalid={problems.includes('end')}
				aria-describedby={problems.includes('end') ? `${uid}-end-hint` : undefined}
				data-problem={problems.includes('end') ? '' : undefined}
				onchange={(e) => {
					const to = e.currentTarget.value;
					onchange({ end: to === dayText(task.end) ? '' : to });
				}}
			/>
			{#if problems.includes('end')}
				<p id="{uid}-end-hint" class="problem">{U.endProblem}</p>
			{/if}
		</div>
	{/if}

	<div class="field">
		<label for="{uid}-note">{U.note}</label>
		<textarea
			id="{uid}-note"
			rows="2"
			maxlength="1000"
			placeholder={f.status === 'on-track' ? undefined : U.noteHint}
			value={f.note}
			oninput={(e) => onchange({ note: e.currentTarget.value })}></textarea>
	</div>

	{#if !task.milestone}
		<details open={f.days.length > 0 || undefined}>
			<summary>{U.days}</summary>
			<div class="days">
				{#each ranges as [from, to], i (i)}
					<div class="range">
						<label>
							{U.from}
							<input
								type="date"
								value={from}
								data-problem={problems.includes('days') && i === 0 ? '' : undefined}
								onchange={(e) => setDay(i, 0, e.currentTarget.value)}
							/>
						</label>
						<label>
							{U.to}
							<input
								type="date"
								value={to}
								min={from || undefined}
								onchange={(e) => setDay(i, 1, e.currentTarget.value)}
							/>
						</label>
						{#if ranges.length > 1}
							<button
								type="button"
								class="link"
								onclick={() => onchange({ days: ranges.filter((_, k) => k !== i) })}
							>
								{U.removeDays}
							</button>
						{/if}
					</div>
				{/each}
				{#if problems.includes('days')}<p class="problem">{U.daysProblem}</p>{/if}
				<button
					type="button"
					class="link"
					onclick={() => onchange({ days: [...ranges, ['', '']] })}
				>
					{U.addDays}
				</button>
			</div>
		</details>
	{/if}
</div>

<style>
	.questions,
	.days {
		display: grid;
		gap: var(--space-4);
	}
	.field {
		display: grid;
		gap: var(--space-2);
	}
	.top {
		display: flex;
		justify-content: space-between;
	}
	label,
	legend,
	summary {
		font-weight: 600;
	}
	legend {
		padding: 0;
	}
	output {
		font-variant-numeric: tabular-nums;
	}
	fieldset {
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-6);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-tap);
		font-weight: 400;
		cursor: pointer;
	}
	.check input {
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	input[type='range'] {
		inline-size: 100%;
		block-size: var(--size-tap);
		margin: 0;
		accent-color: var(--color-accent);
	}
	input:is([type='text'], [type='date']),
	textarea {
		min-block-size: var(--size-tap);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
	}
	textarea {
		inline-size: 100%;
		padding-block: var(--space-2);
		resize: vertical;
	}
	[aria-invalid='true'],
	[data-problem] {
		border-color: var(--color-ruby) !important;
	}
	.amount {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}
	.amount input {
		inline-size: 6rem;
	}
	.date {
		justify-self: start;
	}
	p {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.problem {
		color: var(--color-ruby-ink);
	}
	summary {
		display: list-item;
		padding-block: var(--space-3);
		cursor: pointer;
	}
	.range {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 12rem));
		align-items: end;
		gap: var(--space-3);
	}
	.range input {
		inline-size: 100%;
		min-inline-size: 0;
	}
	.range label {
		display: grid;
		gap: var(--space-1);
		font-size: var(--text-sm);
		font-weight: 400;
	}
	.link {
		justify-self: start;
		min-block-size: var(--size-tap);
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
