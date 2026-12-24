<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The freeze (ADR-0029; phase-5.md release 10): the date, the tasks behind with their "Work left", a trial
	in the engine with the tasks that would move, and the yes that writes it. The flow is
	lib/state/freeze-flow.svelte.ts. A sheet at the foot of a phone, a dialog of its own size on a desktop.
	A lazy chunk, opened by open-freeze.ts.

	Over 400 lines: the sheet's three states share its styles, more than half of the file.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { dayText, FreezeFlow, refusalOf } from '../../lib/state/freeze-flow.svelte';
	import { freezeHost, frozenDay, todayOf } from '../../lib/state/freeze-host';
	import { movedRows, type Change } from '../../lib/state/freeze-moved';
	import { freezeStrings as F } from '../../lib/strings-freeze';
	import type { BehindTask, FreezeWarning } from '../../lib/tjp/edit/freeze-types';
	import Sheet from '../Sheet.svelte';

	let { app, onleft }: { app: AppState; onleft: () => void } = $props();
	const S = F.sheet;
	const uid = $props.id();
	// The app is one object for the life of the shell.
	// svelte-ignore state_referenced_locally
	const flow = new FreezeFlow(freezeHost(app), todayOf(app));
	// svelte-ignore state_referenced_locally
	const title = frozenDay(app) === null ? S.title : F.again.replace('…', '');
	let open = $state(true);
	let body: HTMLElement | undefined = $state();

	/** As many moved tasks as are listed. */
	const LISTED = 100;

	const plan = $derived(flow.plan);
	const name = (id: string): string => app.index?.tasks.get(id)?.name ?? id;
	const rows = $derived.by(() => {
		const trial = flow.trial;
		const project = trial?.basis.result.project;
		return trial?.outcome && project
			? movedRows(trial.outcome.moved.slice(0, LISTED), trial.basis.index, project)
			: [];
	});

	function why({ blocked }: BehindTask): string {
		if (!blocked) return '';
		if (blocked.why === 'successor') return S.successor(F.names(blocked.by.map(name)));
		return blocked.why === 'no-effort' ? S.noEffort : S.textOnly;
	}
	const warning = (w: FreezeWarning): string => S[w.kind](name(w.task));

	function close(): void {
		flow.dispose();
		open = false;
	}
	$effect(() => {
		if (flow.view === 'done') untrack(close);
	});
	// The button that was pressed goes with its view: the focus moves to what the next one says.
	$effect(() => {
		const view = flow.view;
		if (view === 'done' || view === 'writing') return;
		const was = untrack(() => body?.contains(document.activeElement));
		void tick().then(() => {
			if (!was && document.activeElement !== document.body) return;
			body?.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true });
		});
	});

	function pick(e: MouseEvent & { currentTarget: HTMLInputElement }): void {
		try {
			e.currentTarget.showPicker();
		} catch {
			// No picker here, or it is open already.
		}
	}
	/** A year is still being typed: that is no day yet, and the field keeps what is typed. */
	let half = $state(false);
	function dated(value: string): void {
		half = value !== '' && value < '1970';
		if (!half) flow.setDay(value);
	}
	/** Why the day cannot be frozen. No earlier day is left to choose when it is not to be today either. */
	const refusal = $derived.by(() => {
		if (plan?.status !== 'refused') return '';
		if (plan.reason !== 'freeze-early' || flow.day !== flow.last) return refusalOf(plan);
		return plan.affects?.length ? S.workToday : S.statusLater;
	});
	// Another plan is open: this was of the one before.
	// svelte-ignore state_referenced_locally
	const serial = app.openSerial;
	$effect(() => {
		if (app.openSerial !== serial) untrack(close);
	});
</script>

{#snippet changes(kind: 'start' | 'finish', c: Change | null)}
	{#if c}
		<span class="change {kind}">
			<span class="what">{S[kind]}</span>
			<span aria-hidden="true">{S.to(c.from, c.to)}</span>
			<span class="sr-only">{S.toSaid(c.from, c.to)}</span>
		</span>
	{/if}
{/snippet}

{#snippet warnings(list: readonly FreezeWarning[], over: number)}
	{#if list.length > 0 || over > 0}
		<ul class="warnings">
			{#each list as w (`${w.kind} ${w.task}`)}<li>{warning(w)}</li>{/each}
			{#if over > 0}<li>{S.over(over)}</li>{/if}
		</ul>
	{/if}
{/snippet}

<Sheet {open} side="bottom" {title} testid="freeze-sheet" onclose={close} {onleft}>
	<div class="body" bind:this={body}>
		{#if flow.changed}<p class="note" role="status">{S.changed}</p>{/if}

		{#if flow.view === 'trying' || flow.view === 'writing'}
			<p class="trying" role="status" tabindex="-1" data-focus data-testid="freeze-trying">
				<span class="spinner" aria-hidden="true"></span>{S.trying}
			</p>
			<div class="foot">
				<button type="button" onclick={() => flow.cancel()} disabled={flow.view === 'writing'}
					>{S.cancel}</button
				>
			</div>
		{:else if flow.view === 'preview' && flow.trial}
			{@const trial = flow.trial}
			{#if !trial.outcome}
				<p class="summary" tabindex="-1" data-focus data-testid="freeze-summary">{S.nothing}</p>
			{:else}
				<p class="summary" tabindex="-1" data-focus data-testid="freeze-summary">
					<strong
						>{trial.outcome.moved.length === 0
							? S.noneMoved(trial.ticked)
							: S.moved(trial.outcome.moved.length, trial.ticked)}</strong
					>
					<span class="hint">{S.keeps(dayText(flow.day))}</span>
				</p>
				{#if rows.length > 0}
					<ul class="card moved" data-testid="freeze-moved">
						{#each rows as r (r.task)}
							<li data-task={r.task}>
								<span class="task">{r.name}</span>
								{@render changes('start', r.start)}
								{@render changes('finish', r.finish)}
							</li>
						{/each}
						{#if trial.outcome.moved.length > LISTED}
							<li class="hint">{S.more(trial.outcome.moved.length - LISTED)}</li>
						{/if}
					</ul>
				{/if}
				{@render warnings(trial.plan.warnings, trial.outcome.warnings)}
			{/if}
			<div class="foot">
				<button type="button" onclick={() => flow.cancel()}>{S.back}</button>
				{#if trial.outcome}
					<button
						type="button"
						class="primary"
						data-testid="freeze-confirm"
						onclick={() => void flow.confirm()}>{S.confirm}</button
					>
				{/if}
			</div>
		{:else}
			<div class="date">
				<label for="{uid}-day">{S.date}</label>
				<input
					id="{uid}-day"
					type="date"
					max={flow.last}
					value={flow.day}
					required
					aria-describedby="{uid}-hint"
					aria-invalid={flow.late || undefined}
					data-testid="freeze-date"
					onclick={pick}
					oninput={(e) => dated(e.currentTarget.value)}
				/>
				<p class="hint" id="{uid}-hint">{S.hint}</p>
			</div>

			{#if flow.late}
				<p class="problem" role="alert">{S.later}</p>
			{:else if flow.blocked}
				<p class="note" role="status">
					{flow.blocked === 'waiting' ? S.waiting : S.errorsFirst}
				</p>
			{:else if plan?.status === 'refused'}
				<div class="note" role="status" data-testid="freeze-refused">
					<p>{refusal}</p>
					{#if plan.affects?.length}<p class="names">{F.names(plan.affects.map(name))}</p>{/if}
				</div>
			{:else if plan?.status === 'ready'}
				{#if plan.tasks === 0}
					<p class="note" role="status" data-testid="freeze-no-work">{S.noWork}</p>
				{/if}
				{#if plan.behind.length > 0}
					<section aria-labelledby="{uid}-behind">
						<h3 id="{uid}-behind">{S.behind(plan.behind.length)}</h3>
						<ul class="card behind" data-testid="freeze-behind">
							{#each plan.behind as b, i (b.task)}
								<li data-task={b.task}>
									{#if b.blocked}
										<div class="which">
											<span class="box" aria-hidden="true"></span>
											<span class="text">
												<span class="task">{name(b.task)}</span>
												<span class="hint">{S.progress(b.complete, b.expected)}</span>
												<span class="hint why">{why(b)}</span>
											</span>
										</div>
									{:else}
										<label class="which">
											<span class="box">
												<input
													type="checkbox"
													checked={flow.ticked.has(b.task)}
													aria-label={S.update(name(b.task))}
													aria-describedby="{uid}-p{i}"
													onchange={(e) => flow.tick(b.task, e.currentTarget.checked)}
												/>
											</span>
											<span class="text">
												<span class="task">{name(b.task)}</span>
												<span class="hint" id="{uid}-p{i}">
													{S.progress(b.complete, b.expected)}
												</span>
											</span>
										</label>
										<label class="left">
											<span aria-hidden="true">{S.left}</span>
											<input
												type="text"
												value={flow.left(b.task)}
												aria-label={S.leftOf(name(b.task))}
												aria-invalid={flow.bad === b.task || undefined}
												aria-describedby={flow.bad === b.task ? `${uid}-bad` : undefined}
												autocapitalize="off"
												autocomplete="off"
												spellcheck="false"
												oninput={(e) => flow.type(b.task, e.currentTarget.value)}
											/>
										</label>
										{#if flow.bad === b.task}
											<p class="wrong" id="{uid}-bad" role="alert">{S.badLeft}</p>
										{/if}
									{/if}
								</li>
							{/each}
						</ul>
					</section>
				{/if}
				{@render warnings(plan.warnings, 0)}
			{/if}

			{#if flow.problem}
				<p class="problem" role="alert" data-testid="freeze-problem">{flow.problem}</p>
			{/if}
			<div class="foot">
				<button type="button" onclick={close}>{S.cancel}</button>
				<button
					type="button"
					class="primary"
					data-testid="freeze-preview"
					data-focus
					disabled={half || plan?.status !== 'ready'}
					onclick={() => void flow.preview()}>{S.preview}</button
				>
			</div>
		{/if}
	</div>
</Sheet>

<style>
	.body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-4);
		font-size: var(--text-sm);
		line-height: var(--leading);
		overflow-wrap: anywhere;
	}
	p,
	h3,
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.date {
		display: grid;
		grid-template-columns: auto minmax(0, 12rem);
		align-items: center;
		justify-content: start;
		gap: var(--space-2) var(--space-4);
	}
	.date > label {
		font-weight: 600;
	}
	.date > .hint {
		grid-column: 1 / -1;
	}
	input[type='date'],
	input[type='text'] {
		box-sizing: border-box;
		min-inline-size: 0;
		inline-size: 100%;
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		text-align: start;
	}
	input[type='date'] {
		/* iOS centres the text and sizes the field by its content without these. */
		appearance: none;
	}
	input::-webkit-date-and-time-value {
		text-align: start;
	}
	input[aria-invalid] {
		border-color: var(--color-diagnostic-error);
	}
	section {
		display: grid;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	h3 {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	.card {
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
	}
	.card > li + li {
		border-block-start: 1px solid var(--color-border);
	}
	.behind > li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-4);
		padding: var(--space-2) var(--space-4) var(--space-2) var(--space-3);
	}
	.which {
		display: flex;
		/* Beside "Work left" where both have room, as in the dialog; over it on a phone. */
		flex: 1 1 14rem;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
		min-block-size: var(--size-control);
	}
	label.which {
		cursor: pointer;
	}
	.box {
		display: grid;
		flex: none;
		place-items: center;
		inline-size: 1.75rem;
	}
	input[type='checkbox'] {
		inline-size: 1.125rem;
		block-size: 1.125rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.text {
		display: grid;
		min-inline-size: 0;
	}
	.task {
		font-weight: 600;
	}
	.left {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-2);
		margin-inline-start: auto;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.left input {
		inline-size: 5.5rem;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.wrong {
		flex-basis: 100%;
		color: var(--color-diagnostic-error);
		font-size: var(--text-xs);
		text-align: end;
	}
	.note,
	.problem,
	.warnings {
		display: grid;
		gap: var(--space-1);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-brass-wash);
		color: var(--color-brass-ink);
	}
	.problem {
		background: var(--color-surface);
		border: 1px solid var(--color-diagnostic-error);
		color: var(--color-diagnostic-error);
	}
	.names {
		font-weight: 600;
	}
	.summary {
		display: grid;
		gap: var(--space-1);
		outline: none;
	}
	.summary strong {
		font-size: var(--text-md);
	}
	.moved > li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--space-4);
		padding: var(--space-2) var(--space-4);
	}
	.moved .task {
		flex: 1 1 100%;
	}
	.change {
		display: inline-flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		font-variant-numeric: tabular-nums;
	}
	.what {
		color: var(--color-text-muted);
	}
	/* Room for a row per task where there is room: the names left, the dates in two columns. */
	@media (min-width: 600px) {
		.moved {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto auto;
			column-gap: var(--space-4);
		}
		.moved > li {
			display: grid;
			grid-column: 1 / -1;
			grid-template-columns: subgrid;
		}
		.moved > li.hint {
			display: block;
		}
		.moved .change {
			flex-wrap: nowrap;
		}
		.moved .start {
			grid-column: 2;
		}
		.moved .finish {
			grid-column: 3;
		}
	}
	.trying {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		min-block-size: 6rem;
		outline: none;
	}
	.spinner {
		inline-size: 1.25rem;
		block-size: 1.25rem;
		border: 2px solid var(--color-border-strong);
		border-block-start-color: var(--color-accent);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			rotate: 1turn;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spinner {
			animation: none;
		}
	}
	/* At the foot of the sheet's scroll. */
	.foot {
		position: sticky;
		inset-block-end: calc(var(--sheet-foot) * -1);
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
		margin: 0 calc(var(--space-4) * -1) calc(var(--sheet-foot) * -1);
		padding: var(--space-3) var(--space-4) var(--sheet-foot);
		border-block-start: 1px solid var(--color-border);
		background: var(--color-surface);
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-inline-size: 6rem;
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	button.primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	:is(button, input):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button,
		.which,
		input[type='date'],
		input[type='text'] {
			min-block-size: var(--size-tap);
		}
		input[type='date'],
		input[type='text'],
		.left input {
			/* 16 px at least, so that iOS does not zoom when a field takes the focus. */
			font-size: max(16px, var(--text-md));
		}
		.box {
			inline-size: 2rem;
		}
		input[type='checkbox'] {
			inline-size: 1.375rem;
			block-size: 1.375rem;
		}
	}
</style>
