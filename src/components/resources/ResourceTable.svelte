<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The resource table (phase-3.md 9.6, 7.1 W6 and W7, 10): the people of the plan as a DOM
	`role="treegrid"`, one row per resource in plan order with its groups, showing the id (monospace),
	the name, the group, the efficiency, the hours booked in the frame and a "text only" badge.

	It has two places. On a phone it is the Team segment, with its own scroll and the add buttons and
	form at its foot; each row has its initials, name, a strip of eight weeks' load from the status
	date and the hours booked, and a tap opens under it PersonPanel.svelte (this week, tasks, next
	leave; Details, Workload, Move, Delete), a second tap closes it (phase-5.md release 5c). On a desktop and a tablet it is the frozen left side of the lanes (`joined`, ADR-0025 #5): one
	table, each person once, whose rows are level with their lanes in the lanes' one scroll container
	(Lanes.svelte draws the lanes for these rows, and has the buttons in its bar). The table itself
	only reads: every change of the plan is a command of ResourceTable (resource-table.svelte.ts),
	which goes through the edit dispatcher.

	Keys, on a row (the one in the tab order is the focused row, else the selected one, else the
	first): Up and Down, Home and End, Page Up and Down move; Right opens a group or moves into it,
	Left closes it or moves to the group; Enter selects and moves into the details; Space selects;
	F2 renames in place (on a phone Space is a tap, and Escape closes what it opened); Delete removes; Alt+Shift+Arrow moves the person (W6: up and down among
	siblings, Right into the group above, Left out of its group). A pointer drags the grip at the end
	of the name (the shared row drag: a mouse after 3 px, a finger after the 350 ms long-press). The
	ways without a drag or a key (WCAG 2.5.7) are the person's details: the name, the group select,
	Move up and Move down, Delete (polish 35: the row menu that repeated them is gone). A narrow pane
	(a tablet, a phone) shows the name and hours; the other columns stay in the table for a screen
	reader.

	Over 400 lines on purpose: about half is the styles (the narrow, coarse-pointer and phone rules
	included), and the rest is one invariant, which row holds the focus and which one is open, which
	the template, the keys and the drag all read; the commands are in resource-table.svelte.ts.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { dropRows, hoursText, tableWindow } from '../../lib/resources/rows';
	import type { TeamWeeks, Week } from '../../lib/resources/week-load';
	import { whenIdle } from '../../lib/gantt/analysis';
	import { resourceOrder } from '../../lib/gantt/resource-order';
	import { placeholdersOf } from '../../lib/resources/placeholders';
	import type { AppState } from '../../lib/state/app.svelte';
	import { gestureStrings, strings } from '../../lib/strings';
	import { resourceStrings as R } from '../../lib/strings-resources';
	import Icon from '../Icon.svelte';
	import { LazyModule } from '../people/lazy.svelte';
	import ViewFailed from '../people/ViewFailed.svelte';
	import Avatar from '../work/Avatar.svelte';
	import RowDropMarks from '../gantt/RowDropMarks.svelte';
	import { RowDrag } from '../gantt/row-drag.svelte';
	import AddPeople from './AddPeople.svelte';
	import AddPeopleForm from './AddPeopleForm.svelte';
	import { ResourceTable, type Joined } from './resource-table.svelte';

	interface Props {
		app: AppState;
		/** Fills the area of a phone (the Team segment). */
		phone?: boolean;
		joined?: Joined | null;
	}
	let { app, phone = false, joined = null }: Props = $props();

	// The app is one object for the life of the shell; the commands read it live.
	// svelte-ignore state_referenced_locally
	const t = joined?.t ?? new ResourceTable(app);
	const uid = $props.id();
	let root: HTMLDivElement | undefined = $state();
	let own: HTMLDivElement | undefined = $state();
	let body: HTMLDivElement | undefined = $state();
	let ownTop = $state(0);
	let ownHeight = $state(0);
	let ownRow = $state(40);
	/** The header over the rows of the table's own scroll container, px (a phone shows none). */
	const HEAD = $derived(phone ? 0 : 32);
	const scroller = $derived(joined ? joined.scroller : own);
	const scrollTop = $derived(joined ? joined.scrollTop : ownTop);
	const viewport = $derived(joined ? joined.viewport : Math.max(0, ownHeight - HEAD));
	const rowHeight = $derived(joined ? joined.rowHeight : ownRow);

	const rows = $derived(t.rows);
	const win = $derived(tableWindow(rows.length, scrollTop, viewport, rowHeight));
	const shown = $derived(rows.slice(win.start, win.end));
	const focused = $derived(
		t.focusKey !== null && rows.some((r) => r.node.key === t.focusKey)
			? t.focusKey
			: (t.selectedKey ?? rows[0]?.node.key ?? null),
	);
	const selected = $derived(t.selectedKey);
	// The tab stop is the focused row, but the table mounts only the rows in view above 100 rows: when
	// that one has scrolled out of the window the selected row, else the first mounted one, takes it,
	// so Tab always lands in the grid.
	const tabStop = $derived(
		shown.some((r) => r.node.key === focused)
			? focused
			: shown.some((r) => r.node.key === selected)
				? selected
				: (shown[0]?.node.key ?? null),
	);
	/**
	 * The colour of a person's initials: their place in the result, as every view has it; else
	 * their place among the people here.
	 */
	const order = $derived(resourceOrder(app.run?.lastGood?.result ?? null));
	const places = $derived(
		new Map(t.nodes.filter((n) => n.children.length === 0).map((n, i) => [n.key, i])),
	);
	const name = (key: string): string => t.tree.get(key)?.name ?? t.tree.get(key)?.localId ?? key;

	// --- The phone's list: the open row, what it needs, and the weeks' load.
	let openKey = $state<string | null>(null);
	/** It closes when the selection leaves it. */
	const openShown = $derived(phone && openKey === selected ? openKey : null);
	const openIndex = $derived(
		openShown === null ? -1 : rows.findIndex((r) => r.node.key === openShown),
	);
	let panelHeight = $state(0);
	const extras = new LazyModule(() => import('./team-extras'));
	$effect(() => {
		if (phone) extras.load();
	});
	let load = $state.raw<TeamWeeks | null>(null);
	// Worked out only while the People tab is on screen, and when the browser is idle.
	$effect(() => {
		const module = extras.module;
		const result = app.run?.lastGood?.result;
		const index = app.index;
		const plan = app.planKey;
		if (!module || !result || !index || app.phoneTab !== 'people') return;
		return whenIdle(() => (load = module.weeksOf(result, index, plan)));
	});
	const STRIP = Array.from({ length: 8 }, (_, n) => n);
	const hours = (minutes: number): number => Math.round((minutes / 60) * 100) / 100;
	/** What a box of the strip shows; no class: no such week. */
	const shade = (w: Week | undefined): string =>
		!w ? '' : w.band === 'spare' ? (w.booked > 0 ? 'part' : 'free') : w.band;
	/** The strip in words, for a screen reader. */
	function spoken(weeks: readonly Week[]): string | undefined {
		const project = app.run?.lastGood?.result.project;
		if (!load || !extras.module || !project) return undefined;
		return R.team.loadByWeek(
			extras.module.dayText(project, load.from),
			weeks
				.map((w) => R.team.week(hours(w.booked), hoursText(w.available), w.band === 'over'))
				.join(', '),
		);
	}

	const rowOf = (key: string): HTMLElement | null =>
		root?.querySelector<HTMLElement>(`[role="row"][data-key="${CSS.escape(key)}"]`) ?? null;

	/** A tap opens what is under the name; a second one closes it. */
	async function tap(key: string): Promise<void> {
		const node = t.tree.get(key);
		if (!node || node.id === null) return;
		if (openShown === key) {
			openKey = null;
			return;
		}
		const el = rowOf(key);
		const top = el?.getBoundingClientRect().top ?? 0;
		t.focusKey = key;
		app.selection.selectResource(node.id, 'visual');
		openKey = key;
		await tick();
		if (!el || !own) return;
		// The row stays under the finger when a panel above it closes, and its own comes into view.
		own.scrollTop += el.getBoundingClientRect().top - top;
		el.scrollIntoView({ block: 'nearest' });
	}

	// A move from the panel keeps its buttons under the finger.
	$effect.pre(() => {
		void t.rows;
		untrack(() => {
			const key = openShown;
			const top = key === null ? undefined : rowOf(key)?.getBoundingClientRect().top;
			if (key === null || top === undefined) return;
			void tick().then(() => {
				const now = rowOf(key)?.getBoundingClientRect().top;
				if (own && now !== undefined) own.scrollTop += now - top;
			});
		});
	});

	const drag = new RowDrag({
		rows: () => dropRows(t.rows, app.index),
		tree: () => t.tree,
		roots: () => t.roots,
		rowHeight: () => rowHeight,
		gap: () => (openIndex < 0 ? null : { after: openIndex, px: panelHeight }),
		bodyTop: () => body?.getBoundingClientRect().top ?? 0,
		visible: () => {
			const r = scroller?.getBoundingClientRect();
			if (r && joined) {
				const right = root?.getBoundingClientRect().right ?? r.right;
				return { left: r.left, top: r.top + joined.headerHeight, right, bottom: r.bottom };
			}
			return { left: r?.left ?? 0, top: r?.top ?? 0, right: r?.right ?? 0, bottom: r?.bottom ?? 0 };
		},
		scroller: () => scroller,
		nameOf: name,
		open: (key) => t.open(key),
		// The drop names the parent by its id; the table's commands name outline keys.
		// The place was read from the tree shown now: the dispatcher refuses the move if the text
		// has since changed what it means.
		move: (key, parent, index, basedOn) =>
			void t.regroup(key, parent === null ? null : `resource:${parent}`, index, basedOn),
		version: () => app.outline.version,
		announce: (text) => (t.announcement = text),
	});

	onMount(() => {
		const measure = (): void => {
			if (!root) return;
			const h = parseFloat(getComputedStyle(root).getPropertyValue('--table-row'));
			if (Number.isFinite(h) && h > 0) ownRow = h;
			ownHeight = own?.clientHeight ?? 0;
		};
		measure();
		const ro = new ResizeObserver(measure);
		if (own) ro.observe(own);
		const list = own ?? root;
		const off = list ? drag.attach(list) : () => undefined;
		return () => {
			ro.disconnect();
			off();
		};
	});

	/** Moves the focus to a row, scrolling it into the mounted window first. */
	async function focusRow(key: string | null): Promise<void> {
		if (key === null) return;
		t.focusKey = key;
		const i = rows.findIndex((r) => r.node.key === key);
		if (i < 0 || !scroller) return;
		const top = i * rowHeight + (openIndex >= 0 && openIndex < i ? panelHeight : 0);
		if (top < scroller.scrollTop) scroller.scrollTop = top;
		else if (top + rowHeight > scroller.scrollTop + viewport)
			scroller.scrollTop = top + rowHeight - viewport;
		await tick();
		rowOf(key)?.focus({ preventScroll: true });
	}

	// A new person or group has the focus on its row once the outline has it.
	let lastFocus: string | null = null;
	$effect(() => {
		const key = t.focusKey;
		if (key === lastFocus) return;
		lastFocus = key;
		if (
			key !== null &&
			rows.some((r) => r.node.key === key) &&
			root?.contains(document.activeElement)
		)
			untrack(() => void focusRow(key));
	});
	// After an add the form is gone: the focus goes to the new row, once the outline has it.
	$effect(() => {
		const key = t.landing;
		if (key === null || !rows.some((r) => r.node.key === key)) return;
		untrack(() => {
			t.landing = null;
			void focusRow(key);
		});
	});

	function onkeydown(e: KeyboardEvent, i: number): void {
		const row = rows[i];
		if (!row) return;
		const key = row.node.key;
		if (e.key === 'Escape' && openShown === key && !e.defaultPrevented) {
			e.preventDefault();
			openKey = null;
			void focusRow(key);
			return;
		}
		// The keys below are the row's own, not those of what is in it.
		if (e.target !== e.currentTarget) return;
		if (e.altKey && e.shiftKey && e.key.startsWith('Arrow')) {
			e.preventDefault();
			const step = { ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'indent', ArrowLeft: 'outdent' }[
				e.key
			];
			if (step === 'up' || step === 'down' || step === 'indent' || step === 'outdent')
				void t.step(key, step);
			return;
		}
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		const page = Math.max(1, Math.floor(viewport / rowHeight) - 1);
		const go = (n: number): void => {
			e.preventDefault();
			void focusRow(rows[Math.max(0, Math.min(rows.length - 1, n))]?.node.key ?? null);
		};
		switch (e.key) {
			case 'ArrowDown':
				return go(i + 1);
			case 'ArrowUp':
				return go(i - 1);
			case 'Home':
				return go(0);
			case 'End':
				return go(rows.length - 1);
			case 'PageDown':
				return go(i + page);
			case 'PageUp':
				return go(i - page);
			case 'ArrowRight':
				e.preventDefault();
				if (row.expandable && !row.expanded) t.toggle(key);
				else if (row.expandable) void focusRow(rows[i + 1]?.node.key ?? null);
				return;
			case 'ArrowLeft':
				e.preventDefault();
				if (row.expandable && row.expanded) t.toggle(key);
				else if (row.node.parent !== null) void focusRow(row.node.parent);
				return;
			case 'Enter':
				e.preventDefault();
				return t.openDetails(key);
			case ' ':
				e.preventDefault();
				return phone ? void tap(key) : t.select(key);
			case 'F2':
				e.preventDefault();
				if (row.node.id !== null && row.node.textOnly === null) t.renaming = key;
				return;
			case 'Delete':
				e.preventDefault();
				if (row.node.id !== null) void t.remove(key);
				return;
		}
	}

	/** What a row says as a whole to a screen reader (its cells follow). */
	const describe = (r: (typeof rows)[number]): string =>
		[
			r.node.name ?? r.node.localId,
			r.expandable ? R.table.group : null,
			r.groupName !== null ? R.table.in(r.groupName) : null,
			r.booked !== null ? R.table.bookedSpoken(hoursText(r.booked)) : null,
			// A group's `aria-expanded` is about its members; what opened under its name is said here.
			r.expandable && openShown === r.node.key
				? R.team.actionsFor(r.node.name ?? r.node.localId)
				: null,
		]
			.filter((x) => x !== null)
			.join(', ');

	function startRename(node: HTMLInputElement): void {
		node.focus();
		node.select();
	}
</script>

<div
	class="table"
	class:phone
	class:joined={joined !== null}
	bind:this={root}
	style:--table-row={joined ? `${joined.rowHeight}px` : null}
	style:--table-head="{joined ? joined.headerHeight : HEAD}px"
	data-testid="resource-table"
	aria-label={R.table.region}
	role="region"
>
	{#snippet tools()}
		<div class="toolbar"><AddPeople {t} /></div>
	{/snippet}
	{#snippet addForm()}
		{#if t.adding !== null}
			<AddPeopleForm {t} />
		{/if}
	{/snippet}
	{#if !joined && !phone}
		{@render tools()}
		{@render addForm()}
	{/if}
	<div class="scroller" bind:this={own} onscroll={() => (ownTop = own?.scrollTop ?? 0)}>
		<div
			class="grid"
			role="treegrid"
			aria-label={R.table.label}
			aria-rowcount={rows.length + 1}
			aria-colcount={phone ? 6 : 5}
			aria-describedby="{uid}-keys"
			data-testid="resource-grid"
		>
			<div class="head" role="row" aria-rowindex={1}>
				<div class="c name" role="columnheader">{R.table.col.name}</div>
				<div class="c id" role="columnheader">{R.table.col.id}</div>
				<div class="c group" role="columnheader">{R.table.col.group}</div>
				<div class="c eff" role="columnheader">{R.table.col.efficiency}</div>
				{#if phone}<div class="c strip" role="columnheader">{R.team.load}</div>{/if}
				<div class="c booked" role="columnheader">{R.table.col.booked}</div>
			</div>
			<div
				class="body"
				bind:this={body}
				style:--before="{win.before}px"
				style:--after="{win.after}px"
			>
				{#each shown as r, n (r.node.key)}
					{@const i = win.start + n}
					<!-- A treegrid row: one tab stop (the focused row), the keys are above. -->
					<div
						class="row"
						class:selected={selected === r.node.key}
						class:tint={joined !== null && joined.tint === r.node.id}
						class:dragged={drag.view?.dragged === r.node.key}
						class:open={openShown === r.node.key}
						role="row"
						tabindex={tabStop === r.node.key ? 0 : -1}
						data-key={r.node.key}
						data-testid="resource-row"
						aria-label={describe(r)}
						aria-level={r.node.level}
						aria-posinset={r.node.posinset}
						aria-setsize={r.node.setsize}
						aria-rowindex={i + 2}
						aria-expanded={r.expandable ? r.expanded : phone ? openShown === r.node.key : undefined}
						aria-selected={selected === r.node.key}
						onclick={(e) => {
							if (!phone) return t.select(r.node.key);
							if ((e.target as Element).closest('.person-open')) return;
							void tap(r.node.key);
						}}
						onfocus={() => (t.focusKey = r.node.key)}
						onkeydown={(e) => onkeydown(e, i)}
					>
						<div class="c name" role="rowheader" style:--level={r.node.level - 1}>
							{#if !phone || r.expandable}
								<span
									class="twisty"
									class:leaf={!r.expandable}
									aria-hidden="true"
									onclick={(e) => {
										// A group's chevron opens and closes it; the space of a person selects the row.
										if (!r.expandable) return;
										e.stopPropagation();
										t.toggle(r.node.key);
									}}
								>
									{#if r.expandable}<span class="chevron" class:open={r.expanded}
											><Icon name="chevronRight" size={14} /></span
										>{/if}
								</span>
							{/if}
							{#if (phone || joined) && !r.expandable}
								<Avatar
									person={{
										id: r.node.id ?? r.node.localId,
										name: r.node.name ?? r.node.localId,
										index: order.get(r.node.id ?? '') ?? places.get(r.node.key) ?? 0,
										placeholder: placeholdersOf(app.index).has(r.node.id ?? ''),
									}}
								/>
							{/if}
							{#if t.renaming === r.node.key}
								<input
									class="rename"
									type="text"
									value={r.node.name ?? ''}
									aria-label={gestureStrings.row.renameLabel(r.node.name ?? r.node.localId)}
									use:startRename
									onclick={(e) => e.stopPropagation()}
									onkeydown={(e) => {
										if (e.key === 'Enter') {
											e.preventDefault();
											void t.rename(r.node.key, e.currentTarget.value);
											void focusRow(r.node.key);
										} else if (e.key === 'Escape') {
											e.preventDefault();
											e.stopPropagation();
											t.renaming = null;
											void focusRow(r.node.key);
										}
									}}
									onblur={(e) => {
										if (t.renaming === r.node.key) void t.rename(r.node.key, e.currentTarget.value);
									}}
								/>
							{:else}
								<!-- A double click renames with a mouse; F2 and the row menu do it for everyone. -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<span
									class="label"
									class:summary={r.expandable}
									ondblclick={() => {
										if (!phone && r.node.id !== null && r.node.textOnly === null)
											t.renaming = r.node.key;
									}}>{r.node.name ?? r.node.localId}</span
								>
							{/if}
							{#if r.node.textOnly}
								<span class="badge"
									>{strings.outline.textOnly}<span class="sr-only">
										. {strings.outline.reason[r.node.textOnly]}</span
									></span
								>
							{/if}
							{#if t.renaming !== r.node.key && r.node.id !== null}
								<span
									class="grip"
									aria-hidden="true"
									data-testid="resource-grip"
									onpointerdown={(e) => {
										if (e.button === 0) drag.down(e, r.node.key);
									}}
									onclick={(e) => e.stopPropagation()}
								>
									<Icon name="grip" size={14} />
								</span>
							{/if}
						</div>
						<div class="c id" role="gridcell"><code>{r.node.id ?? r.node.localId}</code></div>
						<div class="c group" role="gridcell">{r.groupName ?? R.table.none}</div>
						<div class="c eff" role="gridcell">{r.efficiency ?? R.table.none}</div>
						{#if phone}
							{@const weeks = load?.rows.get(r.node.id ?? '')}
							<div class="c strip" role="gridcell">
								{#if weeks}
									<span class="weeks" role="img" aria-label={spoken(weeks)}>
										{#each STRIP as n (n)}<i class={shade(weeks[n])}></i>{/each}
									</span>
								{/if}
							</div>
						{/if}
						<div class="c booked" role="gridcell">
							{r.booked === null ? R.table.none : hoursText(r.booked)}
						</div>
						{#if openShown === r.node.key}
							<div
								class="person-open"
								role="gridcell"
								aria-colspan={6}
								bind:offsetHeight={panelHeight}
							>
								{#if extras.module}
									{@const Panel = extras.module.PersonPanel}
									<Panel
										{app}
										node={r.node}
										week={load?.rows.get(r.node.id ?? '')?.[0]}
										onremove={() => void t.remove(r.node.key)}
									/>
								{:else if extras.failed}
									<ViewFailed lazy={extras} reload={() => app.reloadPage()} />
								{/if}
							</div>
						{/if}
					</div>
				{/each}
				<RowDropMarks view={drag.view} {rowHeight} />
			</div>
		</div>
	</div>
	{#if phone}
		{@render addForm()}
		{@render tools()}
	{/if}
	<p class="sr-only" id="{uid}-keys">{R.table.keys}</p>
	<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{t.announcement}</div>
</div>

<style>
	.table {
		--table-row: 36px;
		container-type: inline-size;
		display: flex;
		flex-direction: column;
		block-size: 100%;
		min-block-size: 0;
		min-inline-size: 0;
		background: var(--color-gantt-surface);
		color: var(--color-gantt-text);
	}
	.toolbar {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		padding: 7px var(--space-3);
		border-block-end: 1px solid var(--color-gantt-border);
	}
	.scroller {
		flex: 1 1 0;
		min-block-size: 0;
		overflow: auto;
		overscroll-behavior: contain;
	}
	.grid {
		min-inline-size: 100%;
	}
	.head,
	.row {
		display: grid;
		grid-template-columns: minmax(9rem, 1fr) 6rem minmax(5rem, 8rem) 5.5rem 5.5rem;
		align-items: center;
		min-inline-size: 36rem;
	}
	.joined :is(.head, .row) {
		min-inline-size: 0;
	}
	.head {
		position: sticky;
		inset-block-start: 0;
		z-index: 2;
		block-size: var(--table-head);
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface);
		color: var(--color-gantt-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
	}
	/* Beside the lanes the rows scroll with them: the lanes' container is the one that scrolls, and
	   the header is as tall as theirs, with its names on the line of the dates. */
	.joined .scroller {
		overflow: visible;
	}
	.joined .head {
		box-sizing: border-box;
		align-items: end;
		padding-block-end: 6px;
		background: var(--color-gantt-surface-header);
		font-weight: 500;
	}
	.joined .head .name {
		block-size: auto;
	}
	.joined .row {
		box-sizing: border-box;
	}
	.row.tint {
		background: var(--color-gantt-row-selected);
	}
	.c.name :global(.avatar) {
		margin-inline-end: var(--space-1);
	}
	.body {
		position: relative;
		padding-block: var(--before) var(--after);
	}
	.row {
		block-size: var(--table-row);
		border-block-end: 1px solid var(--color-gantt-border);
		cursor: default;
	}
	.row:hover {
		background: var(--color-row-hover);
	}
	.row.selected {
		background: var(--color-gantt-row-selected);
		box-shadow: inset 3px 0 0 var(--color-gantt-accent);
	}
	.row.dragged {
		opacity: 0.55;
	}
	.row:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
	}
	.c {
		min-inline-size: 0;
		padding-inline: var(--space-2);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-sm);
	}
	.c.name {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding-inline-start: calc(var(--space-2) + var(--level, 0) * var(--space-4));
		block-size: 100%;
	}
	.c.id code {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
	}
	.c.eff,
	.c.booked {
		text-align: end;
		font-variant-numeric: tabular-nums;
	}
	.twisty {
		flex: none;
		inline-size: 1.5rem;
		block-size: 100%;
		display: grid;
		place-items: center;
		color: var(--color-gantt-text-muted);
	}
	.chevron {
		display: inline-grid;
		transition: transform var(--motion-fast);
	}
	.chevron.open {
		transform: rotate(90deg);
	}
	.label {
		flex: 0 1 auto;
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.label.summary {
		font-weight: 600;
	}
	.rename {
		flex: 1 1 auto;
		min-inline-size: 0;
		block-size: calc(100% - 8px);
		box-sizing: border-box;
		padding: 0 var(--space-2);
		border: 2px solid var(--color-gantt-accent);
		border-radius: var(--radius-sm);
		background: var(--color-gantt-surface);
		color: var(--color-gantt-text);
		font: inherit;
	}
	.badge {
		flex: none;
		padding: 0 var(--space-1);
		border-radius: var(--radius-pill);
		background: var(--color-badge-bg);
		color: var(--color-badge-text);
		font-size: var(--text-xs);
		line-height: 1.3rem;
	}
	.grip {
		flex: none;
		display: none;
		place-items: center;
		inline-size: 24px;
		block-size: 100%;
		margin-inline-start: auto;
		color: var(--color-gantt-text-faint);
		cursor: grab;
		touch-action: pan-y;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.row:hover .grip,
	.row:focus-within .grip,
	.row.selected .grip {
		display: grid;
	}
	.grip:hover {
		color: var(--color-gantt-text);
	}
	.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	/* A narrow pane (a tablet, a phone): the name and the hours; the other cells stay for a screen reader. */
	@container (max-width: 34rem) {
		.head,
		.row {
			grid-template-columns: minmax(0, 1fr) 5.5rem;
			min-inline-size: 0;
		}
		.c.id,
		.c.group,
		.c.eff {
			position: absolute;
			inline-size: 1px;
			block-size: 1px;
			padding: 0;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}
	@media (pointer: coarse) {
		.table {
			--table-row: 44px;
		}
		.twisty {
			inline-size: 2.75rem;
		}
		.row:hover:not(.selected) .grip,
		.row:focus-within:not(.selected) .grip {
			display: none;
		}
		.grip {
			inline-size: 44px;
		}
	}
	/* The phone's list: name, the weeks' load, the hours; the other cells stay for a screen reader. */
	.table.phone {
		--table-row: 52px;
	}
	.phone .row {
		box-sizing: border-box;
		grid-template-columns: minmax(0, 1fr) auto 4.25rem;
		min-inline-size: 0;
	}
	.phone :is(.head, .c.id, .c.group, .c.eff) {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
	}
	/* A step is the chevron's width, so members line up with their group's name. */
	.phone .c.name {
		padding-inline-start: calc(var(--space-3) + var(--level, 0) * 2.75rem);
	}
	.phone .c.booked {
		padding-inline-end: var(--space-3);
	}
	.phone .row.open {
		block-size: auto;
		grid-template-rows: calc(var(--table-row) - 1px) auto;
	}
	.person-open {
		grid-column: 1 / -1;
		min-inline-size: 0;
		white-space: normal;
	}
	.phone .toolbar {
		border-block: 1px solid var(--color-gantt-border) 0;
	}
	.weeks {
		display: flex;
		gap: 2px;
	}
	/* Never colour alone: empty, half full, full, striped. */
	.weeks i {
		box-sizing: border-box;
		inline-size: 9px;
		block-size: 14px;
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: 2px;
	}
	.weeks .part {
		border-color: var(--load-full);
		background: linear-gradient(to top, var(--load-full) 50%, var(--load-spare) 50%);
	}
	.weeks .full {
		border-color: var(--load-full);
		background: var(--load-full);
	}
	.weeks .over {
		border-color: var(--load-over);
		background: repeating-linear-gradient(
			135deg,
			var(--load-over) 0 3px,
			var(--load-over-ink) 3px 4px
		);
	}
	.weeks .off {
		border-color: var(--load-off);
		background: var(--load-off);
	}
</style>
