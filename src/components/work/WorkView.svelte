<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Work view (phase-5.md, release 1; ADR-0022): My work, one person's tasks by what they ask, and the
	Board, every task by its recorded progress. WorkSlot imports it when it first shows and keeps it
	mounted; its rows are drawn only while it is on screen. It reads the newest good schedule and writes
	only `complete` (work-state.svelte.ts).

	Keys on a row: arrow up and down to the next row, Enter or Space opens it; on the board arrow left
	and right go to the next column, and with Shift they move the card. A moved row keeps its place under
	the finger as far as the list can scroll, and the focus goes with it: to the same part of the stepper,
	else to the row, or to the heading of the shut group it went into. On a swiped board only a task that is
	started takes the view along to its column, with its progress open: after Done or Not started the column stays, the
	focus goes to the card that took its place, and the next task is under the finger.
-->
<script lang="ts">
	import { onDestroy, tick, untrack, type Snippet } from 'svelte';
	import type { FilterView } from '../../lib/gantt/filter';
	import type { AppState } from '../../lib/state/app.svelte';
	import { followPlan } from '../../lib/state/plan-follow';
	import { workStrings as S } from '../../lib/strings-work';
	import { percentFor } from '../../lib/work/items';
	import { WORK_SEGMENTS } from '../../lib/work/prefs';
	import { COLUMNS } from '../../lib/work/types';
	import SegmentTabs from '../people/SegmentTabs.svelte';
	import PlanFilter from '../PlanFilter.svelte';
	import Select from '../ui/Select.svelte';
	import Avatar from './Avatar.svelte';
	import WorkGroups from './WorkGroups.svelte';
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

	const SEGMENTS = WORK_SEGMENTS.map((id) => ({ id, label: S.segment[id] }));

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
	const rowOf = (task: string | null): HTMLElement | null =>
		task === null
			? null
			: (root?.querySelector<HTMLElement>(`[data-task="${CSS.escape(task)}"]`) ?? null);
	const headOf = (row: Element | null | undefined): HTMLElement | null =>
		row?.querySelector<HTMLElement>('.head') ?? null;

	// See the module comment: the row a person is on is held where it is while its group changes.
	$effect.pre(() => {
		void w.items;
		untrack(() => {
			const active = document.activeElement;
			const row = root?.contains(active) ? active?.closest<HTMLElement>('[data-task]') : null;
			const held = row ?? rowOf(w.open);
			const task = held?.dataset['task'];
			if (!held || !task) return;
			const top = held.getBoundingClientRect().top;
			const column = held.dataset['column'];
			const part = active?.closest('.stepper') ? active.getAttribute('aria-label') : null;
			const from = held.closest('section');
			const at = [...(from?.querySelectorAll('[data-task]') ?? [])].indexOf(held);
			void tick().then(() => {
				const now = rowOf(task);
				if (now?.dataset['column'] === column) return;
				const left = w.leaving === task;
				w.leaving = null;
				const lost = row !== null && !root?.contains(document.activeElement);
				if (now && swipe && left && part === null) {
					if (w.open === task) w.open = null;
					const next = from?.querySelectorAll('[data-task]');
					const to = headOf(next?.[Math.min(at, next.length - 1)]) ?? from?.querySelector('h2');
					if (lost) to?.focus({ preventScroll: true });
				} else if (now) {
					const scroller = now.closest<HTMLElement>('[data-scroller]');
					if (columns) {
						const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
						const behavior = swipe && !still ? 'smooth' : 'auto';
						now.scrollIntoView({ block: 'nearest', inline: 'center', behavior });
					} else if (scroller) scroller.scrollTop += now.getBoundingClientRect().top - top;
					const same = [...now.querySelectorAll<HTMLElement>('.stepper [aria-label]:enabled')].find(
						(e) => part !== null && e.getAttribute('aria-label') === part,
					);
					if (lost) (same ?? headOf(now))?.focus({ preventScroll: true });
				} else if (lost) {
					const to = w.items.find((i) => i.task === task)?.column;
					root?.querySelector<HTMLElement>(`[data-toggle="${to}"]`)?.focus({ preventScroll: true });
				}
			});
		});
	});

	function onkeydown(e: KeyboardEvent): void {
		const head = e.target as HTMLElement;
		if (!head.classList.contains('head') || e.altKey || e.ctrlKey || e.metaKey) return;
		const row = head.closest<HTMLElement>('[data-task]');
		const task = row?.dataset['task'];
		if (!row || !task) return;
		const side = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		if (e.key === 'Enter' || e.key === ' ') w.press(task);
		else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			const rows = [
				...((columns ? row.parentElement : root)?.querySelectorAll('[data-task]') ?? []),
			];
			headOf(rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)])?.focus();
		} else if (columns && side !== 0) {
			const at = COLUMNS.findIndex((c) => c === row.dataset['column']);
			if (e.shiftKey) {
				const item = w.items.find((i) => i.task === task);
				let to = COLUMNS[at + side];
				// A milestone has no In progress: it goes over it.
				if (item && to && percentFor(to, item) === null) to = COLUMNS[at + 2 * side];
				if (item && to) void w.move(item, to);
			} else {
				for (let c = at + side; COLUMNS[c]; c += side) {
					const next = root?.querySelector<HTMLElement>(
						`[data-group="${COLUMNS[c]}"] .head[tabindex="0"]`,
					);
					if (next) {
						next.focus();
						break;
					}
				}
			}
		} else return;
		e.preventDefault();
	}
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
	{#if w.segment === 'mine'}
		{#if w.people.length > 0}
			<label class="whose">
				{#if w.person}<Avatar person={w.person} />{/if}
				<span class="sr-only">{S.person}</span>
				<Select
					variant="inline"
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
	{#if w.project}
		<p class="asof">
			{S.asOf(w.day(w.now))}{#if w.nowInPlan}, {S.asOfPlan}{/if}
		</p>
	{/if}
{/snippet}

{#snippet tools()}
	{@render segments()}
	{@render choice()}
	{@render asOf()}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (the keys of the rows, which are buttons) -->
<div
	class="view"
	bind:this={root}
	bind:clientWidth={width}
	{onkeydown}
	data-testid="work-view"
	style:--tree-inset="{app.inspector.sheetHeight}px"
>
	{#if phone}
		<div class="line">
			{@render segments()}
			<span class="choice">{@render choice()}</span>
		</div>
		{@render asOf()}
	{/if}
	<div
		class="panel"
		id="work-panel"
		role={phone ? 'tabpanel' : undefined}
		aria-labelledby={phone ? `work-tab-${w.segment}` : undefined}
	>
		{#if active}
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
					{w}
					{columns}
					{swipe}
					drag={columns && !phone}
					readOnly={app.readOnly}
					{ondetails}
				/>
				{#if columns && !swipe && !app.readOnly}<p class="keys">{S.keys}</p>{/if}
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
	.line + .asof {
		margin: 0;
		padding: 0 var(--space-4) var(--space-2);
		border-block-end: 1px solid var(--color-gantt-border);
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
