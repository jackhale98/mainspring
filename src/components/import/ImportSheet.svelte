<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Import from Microsoft Project (ADR-0027; phase-5.md, release 7): what a chosen file became, before it
	opens. The tasks whose dates are not Project's, what was left out and what was changed, each a line that
	opens to its tasks. "Open plan" opens it as a copy in this browser. A file that is no plan gets
	one message and another try. The shared bottom sheet, opened by `app.importAsk`. A lazy chunk.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { DateChange } from '../../lib/import/msproject/compare';
	import type { ImportNote } from '../../lib/import/msproject/types';
	import type { Detent } from '../../lib/inspector/detent';
	import type { AppState } from '../../lib/state/app.svelte';
	import { LayoutState } from '../../lib/state/layout.svelte';
	import { importStrings as S } from '../../lib/strings-import';
	import { deviceZone } from '../../lib/tjp/new-plan-defaults';
	import Icon from '../Icon.svelte';
	import Sheet from '../Sheet.svelte';
	import { ImportState } from './import-state.svelte';

	let { app }: { app: AppState } = $props();
	const layout = new LayoutState();
	// The app is one object for the life of the shell.
	// svelte-ignore state_referenced_locally
	const im = new ImportState(app);
	onMount(() => () => {
		layout.dispose();
		im.stop();
	});
	let detent = $state<Detent | undefined>('full');
	let input: HTMLInputElement | undefined = $state();
	let body: HTMLElement | undefined = $state();

	$effect(() => {
		const file = app.importAsk;
		if (!file) return;
		detent = 'full';
		untrack(() => void im.read(file, deviceZone()));
	});

	const DATES = 100;
	const days = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
	const times = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
	/** The start and the finish, those that differ: as days, or as times when it is the same day. */
	function moved({ was, now, differs }: DateChange): { what: string; from: string; to: string }[] {
		if (!now) return [];
		return (['start', 'end'] as const).flatMap((k) => {
			if (!differs[k]) return [];
			const [a, b] = [new Date(was[k] * 60_000), new Date(now[k] * 60_000)];
			const [f, g] = days.format(a) === days.format(b) ? [times, time] : [days, days];
			return [{ what: k === 'start' ? S.start : S.finish, from: f.format(a), to: g.format(b) }];
		});
	}
	const named = (n: ImportNote, name: string): string =>
		n.kind === 'date-range' && name === 'StatusDate' ? S.statusDate : name;

	function close(): void {
		im.stop();
		app.importAsk = null;
	}
	async function open(): Promise<void> {
		if (await im.open()) app.importAsk = null;
	}
	function chosen(): void {
		const file = input?.files?.[0];
		if (input) input.value = '';
		if (!file) return;
		app.importAsk = file;
		// The button goes with the message; the report that comes begins here.
		body?.focus({ preventScroll: true });
	}
</script>

{#snippet part(title: string, notes: readonly ImportNote[], id: string)}
	{#if notes.length > 0}
		<section aria-labelledby={id} data-part={id}>
			<h3 {id}>{title}</h3>
			<ul class="card">
				{#each notes as n (n.kind)}
					{@const [head, text] = S.note[n.kind]}
					<li data-kind={n.kind}>
						{#if n.names.length > 0}
							<details>
								<summary>
									<span class="text"><span>{head}</span><span class="hint">{text}</span></span>
									<span class="count">{n.count.toLocaleString()}</span>
									<span class="turn"><Icon name="chevronDown" size={16} /></span>
								</summary>
								<ul class="names">
									{#each n.names as name, i (i)}<li>{named(n, name)}</li>{/each}
									{#if n.count > n.names.length}
										<li class="hint">{S.more(n.count - n.names.length)}</li>
									{/if}
								</ul>
							</details>
						{:else}
							<div class="line">
								<span class="text"><span>{head}</span><span class="hint">{text}</span></span>
								{#if n.count > 1}<span class="count">{n.count.toLocaleString()}</span>{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}
{/snippet}

<Sheet
	open={app.importAsk !== null}
	side="bottom"
	title={S.title}
	testid="import-sheet"
	detent={layout.kind === 'phone' ? detent : undefined}
	ondetent={(d) => (detent = d)}
	onclose={close}
	onleft={() => im.stop()}
>
	<div class="body" data-phase={im.phase.kind} bind:this={body} tabindex="-1">
		{#if im.phase.kind === 'reading'}
			<p role="status">{S.reading}</p>
		{:else if im.phase.kind === 'failed'}
			<p role="alert" data-testid="import-failed">{S.failure[im.phase.reason]}</p>
		{:else}
			{@const plan = im.phase.plan}
			{@const list = typeof im.dates === 'string' ? [] : im.dates}
			{@const outcome =
				typeof im.dates === 'string'
					? S[im.dates]
					: list.length > 0
						? S.moved(list.length, plan.tasks)
						: S.same}
			<div class="plan">
				<strong data-testid="import-name">{plan.name}</strong>
				<span class="hint">{S.size(plan.tasks, plan.people)}</span>
			</div>
			<section aria-labelledby="import-dates" data-part="import-dates">
				<h3 id="import-dates">{S.dates}</h3>
				<div class="card">
					<!-- Stays, so that a screen reader hears each change of it; with a list, the line is the summary. -->
					<p class={list.length > 0 ? 'sr-only' : 'line'} role="status">{outcome}</p>
					{#if list.length > 0}
						<details>
							<summary>
								<span class="text">{outcome}</span>
								<span class="turn"><Icon name="chevronDown" size={16} /></span>
							</summary>
							<ul class="names">
								{#each list.slice(0, DATES) as d (d.task)}
									<li>
										{d.name}
										{#if !d.now}<span class="hint">{S.noDates}</span>{/if}
										{#each moved(d) as { what, from, to } (what)}
											<span class="hint">
												{what}
												<span aria-hidden="true">{S.change(from, to)}</span>
												<span class="sr-only">{S.changeSaid(from, to)}</span>
											</span>
										{/each}
									</li>
								{/each}
								{#if list.length > DATES}
									<li class="hint">{S.more(list.length - DATES)}</li>
								{/if}
							</ul>
						</details>
					{/if}
				</div>
			</section>
			{@render part(S.left, im.left, 'import-left')}
			{@render part(S.changed, im.changed, 'import-changed')}
		{/if}
		<div class="foot">
			<button type="button" onclick={close}>{S.cancel}</button>
			{#if im.phase.kind === 'ready'}
				<button
					type="button"
					class="primary"
					data-testid="import-open"
					aria-disabled={im.opening || undefined}
					onclick={() => void open()}>{im.opening ? S.opening : S.open}</button
				>
			{:else if im.phase.kind === 'failed'}
				<button type="button" class="primary" onclick={() => input?.click()}>{S.choose}</button>
			{/if}
		</div>
		<input
			bind:this={input}
			type="file"
			accept=".xml,.mpp,.mpt,text/xml,application/xml"
			hidden
			tabindex="-1"
			aria-hidden="true"
			data-testid="import-again-input"
			onchange={chosen}
		/>
	</div>
</Sheet>

<style>
	.body {
		display: grid;
		gap: var(--space-4);
		outline: none;
		font-size: var(--text-sm);
		line-height: var(--leading);
	}
	p,
	h3,
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.plan,
	section,
	.text {
		display: grid;
		gap: var(--space-1);
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.plan strong {
		font-size: var(--text-md);
	}
	.text {
		flex: 1;
		gap: 0;
	}
	h3 {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
		letter-spacing: 0.02em;
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.card {
		overflow: hidden;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
	}
	.card > li + li {
		border-block-start: 1px solid var(--color-border);
	}
	.line,
	summary {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-control);
		padding: var(--space-2) var(--space-4);
	}
	summary {
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary:hover {
		background: var(--color-row-hover);
	}
	.count {
		font-variant-numeric: tabular-nums;
	}
	.turn {
		display: flex;
		color: var(--color-text-muted);
	}
	[open] .turn {
		transform: rotate(180deg);
	}
	.names {
		display: grid;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-4) var(--space-3);
	}
	.names li {
		overflow-wrap: anywhere;
	}
	.names li > .hint {
		display: block;
	}
	/* At the foot of the sheet's scroll, as Commit is. */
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
	button[aria-disabled] {
		opacity: 0.6;
		cursor: default;
	}
	:is(button, summary):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	/* Inside the card, which cuts what goes over its corners. */
	summary:focus-visible {
		outline-offset: -3px;
	}
	@media (pointer: coarse) {
		button,
		summary,
		.line {
			min-block-size: var(--size-tap);
		}
	}
</style>
