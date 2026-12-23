<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One person's answers beside the plan (ADR-0024 #5, #6). Each change has a tick of its own; what moves
	dates or goes into a note starts without one, and so does everything in an answer that is not the
	newest. "Apply" writes what is ticked as one edit.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { updatesStrings as S } from '../../lib/strings-updates';
	import type { Answer } from '../../lib/updates/types';
	import { moment, shortDay } from './days';
	import type { UpdatesState } from './updates-state.svelte';

	interface Props {
		app: AppState;
		u: UpdatesState;
		back: () => void;
	}
	let { app, u, back }: Props = $props();
	const uid = $props.id();
	let busy = $state(false);

	const r = $derived(u.review);
	const name = $derived(r?.person?.name ?? '');
	const said = (a: Answer): string =>
		[
			...(a.left ? [S.workLeft(a.left.amount, a.left.unit)] : []),
			...(a.end !== null ? [S.end(shortDay(a.end))] : []),
		].join(' · ');

	async function take(): Promise<void> {
		if (busy) return;
		busy = true;
		const done = await u.take();
		busy = false;
		if (done) back();
	}
</script>

{#if u.elsewhere !== null}
	<div class="review">
		<p>{S.otherPlan}</p>
		<div class="buttons">
			<button type="button" onclick={back}>{S.back}</button>
			<button type="button" class="primary" onclick={() => void u.openPlan()}>{S.openPlan}</button>
		</div>
	</div>
{:else if !r}
	<p role="status">{S.reading}</p>
{:else}
	<div class="review" data-testid="updates-review" data-standing={r.standing}>
		<p class="hint">{S.sent(moment(r.reply.at))}</p>
		{#if r.standing !== 'new'}<p class="notice" role="note">{S.standing[r.standing](name)}</p>{/if}
		{#if !r.person}<p class="notice" role="note">{S.noPerson}</p>{/if}
		{#if app.readOnly}<p class="notice" role="note">{S.readOnly}</p>{/if}
		{#if r.reply.note}
			<div class="general">
				<strong>{S.note(name)}</strong>
				<p class="quote">{r.reply.note}</p>
			</div>
		{/if}

		<ul class="tasks">
			{#each r.tasks as t (t.ref)}
				{@const a = t.answer}
				{@const offers = u.offers(t)}
				{@const facts = said(a)}
				<li data-ref={t.ref}>
					<div class="head">
						<h3>
							{t.name || S.unknownTask}{#if t.group}<span class="group">{t.group}</span>{/if}
						</h3>
						{#if a.status !== 'on-track'}
							<span class="status" data-status={a.status}>{S.status[a.status]}</span>
						{/if}
					</div>
					{#if facts}<p class="hint">{facts}</p>{/if}
					{#if a.note}<p class="quote">{a.note}</p>{/if}
					{#if t.notSent}<p class="hint">{S.notSent}</p>
					{:else if t.task === null}<p class="hint">{S.gone}</p>
					{:else}
						{#if t.changedSince}<p class="wrong">{S.changedSince(t.now)}</p>{/if}
						{#if offers.length === 0}<p class="hint">{S.same}</p>{/if}
						{#each offers as { key, offer: o } (key)}
							{@const id = `${uid}-${key}`}
							{@const clash = u.ticked.has(key) ? null : u.clash(t, o)}
							{@const more = [
								o.note,
								o.refused,
								clash && S.sameDays(clash),
								o.affects.length > 0 && `${S.copies} ${o.affects.join(', ')}`,
							].filter(Boolean)}
							<div class="offer" data-kind={o.kind}>
								<label class:off={o.refused !== null}>
									<input
										type="checkbox"
										checked={o.refused === null && u.ticked.has(key)}
										disabled={o.refused !== null || app.readOnly}
										aria-describedby={more.length > 0 ? id : undefined}
										onchange={(e) => u.tick(t, o, e.currentTarget.checked)}
									/>
									<span
										>{o.attr ? S.attr(o.attr) : S.kind[o.kind]}
										<strong>{o.kind === 'note' ? '' : S.change(o.from, o.to)}</strong
										>{#if o.kind === 'size'}<span class="moves">{S.moves}</span>{/if}</span
									>
								</label>
								{#if more.length > 0}<p class="hint more" {id}>{more.join(' ')}</p>{/if}
							</div>
						{/each}
					{/if}
				</li>
			{/each}
		</ul>

		<div class="buttons foot">
			{#if u.failed}<p class="wrong" role="alert">{S.failed[u.failed]}</p>{/if}
			<button type="button" onclick={back}>{S.back}</button>
			{#if !app.readOnly}
				<button
					type="button"
					class="primary"
					data-testid="updates-take"
					aria-disabled={busy || undefined}
					onclick={() => void take()}>{S.take(u.count)}</button
				>
			{/if}
		</div>
	</div>
{/if}

<style>
	.review,
	.tasks,
	.general {
		display: grid;
		gap: var(--space-3);
	}
	p,
	h3 {
		margin: 0;
		line-height: var(--leading);
	}
	.general {
		gap: var(--space-1);
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.wrong {
		color: var(--color-ruby-ink);
	}
	.notice {
		padding: var(--space-3) var(--space-4);
		border-inline-start: 3px solid var(--color-accent);
		background: var(--color-bg);
	}
	.quote {
		padding-inline-start: var(--space-3);
		border-inline-start: 2px solid var(--color-border-strong);
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.tasks {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: grid;
		gap: var(--space-2);
		padding: var(--space-3) var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
	}
	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
	}
	h3 {
		min-inline-size: 0;
		font-size: var(--text-base);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.group {
		display: block;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 400;
	}
	.status {
		flex: none;
		color: var(--color-ruby-ink);
		font-weight: 600;
	}
	label {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-control);
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	label.off {
		color: var(--color-text-muted);
		cursor: default;
	}
	input {
		flex: none;
		inline-size: 1.125rem;
		block-size: 1.125rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.moves {
		margin-inline-start: var(--space-2);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.more {
		padding-inline-start: calc(1.125rem + var(--space-3));
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	/* At the foot of the sheet's scroll, as Commit is. */
	.foot {
		position: sticky;
		inset-block-end: calc(var(--sheet-foot) * -1);
		margin: 0 calc(var(--space-4) * -1) calc(var(--sheet-foot) * -1);
		padding: var(--space-3) var(--space-4) var(--sheet-foot);
		border-block-start: 1px solid var(--color-border);
		background: var(--color-surface);
	}
	button {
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
	:is(button, input):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button,
		label {
			min-block-size: var(--size-tap);
		}
	}
</style>
