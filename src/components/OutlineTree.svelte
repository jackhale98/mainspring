<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One outline tree (tasks or resources) as an ARIA tree (phase-1.md 8.2). The rows are a flat
	list with aria-level, aria-posinset and aria-setsize, so a list above 200 rows can render only
	the rows in view without changing what a screen reader is told. One row is in the tab order
	(roving tabindex); arrows move, expand and collapse; Enter or Space selects the declaration in
	the editor. On the phone's Plan tab (`onreveal` given) that is two actions: a tap or Enter only
	selects, and the selected row has its own "Show in text" button, so the Plan tab's Add task (+)
	can act on the selection (polish 23).

	Over 400 lines: the window, the roving focus, the scroll and the open row's extra height share the
	same measurements, and the rows are drawn from them; the actions and the words are apart.
-->
<script lang="ts">
	import { tick, untrack, type Component, type Snippet } from 'svelte';
	import { strings, toastStrings } from '../lib/strings';
	import type { RowFacts } from '../lib/state/outline-facts';
	import Icon from './Icon.svelte';
	import type { RowDrag, RowDragView } from './gantt/row-drag.svelte';
	import type { TreeGeometry } from './plan-drag.svelte';
	import StatusGlyph from './app/StatusGlyph.svelte';
	import {
		visibleRows,
		windowRows,
		type OutlineNode,
		type OutlineRow,
		type OutlineView,
	} from '../lib/state/outline';

	interface Props {
		label: string;
		nodes: readonly OutlineNode[];
		collapsed: ReadonlySet<string>;
		errors: ReadonlyMap<string, number>;
		emptyText: string;
		ontoggle: (key: string) => void;
		onselect: (node: OutlineNode) => void;
		/**
		 * The phone's Plan tab: `onselect` only selects, and this is the explicit "Show in text" on the
		 * selected row. Without it (the sidebar, the drawer) `onselect` reveals the source as before.
		 */
		onreveal?: ((node: OutlineNode) => void) | undefined;
		/**
		 * Where the person was, kept by the owner across an unmount (a phone drops the Plan tab's
		 * tree while another tab shows): written as they scroll and select, read when mounted.
		 */
		view?: OutlineView | undefined;
		/**
		 * What a row's second line says (the Plan tab); null while its code or a schedule is on the way.
		 * Given at all, every row is two lines high, so the list does not jump when the words come.
		 */
		facts?: ((id: string) => RowFacts) | null | undefined;
		/**
		 * The selected row's actions (the Plan tab), right under its words: part of the row, so the row is
		 * higher while it is selected. `stop` says whether its buttons are in the tab order;
		 * `labelId` is for the button with words, which are part of the row's name (WCAG 2.5.3).
		 */
		actions?: Snippet<[node: OutlineNode, stop: boolean, labelId: string]> | undefined;
		/** The app's selected key, followed while the tree is shown (the Plan tab); undefined: the tree's own. */
		selected?: string | null | undefined;
		/** The status mark of a task, when it has one (ADR-0029). */
		mark?: Snippet<[id: string]> | undefined;
		/** How many findings plan health has about a task (T35): a small mark on its row. */
		problems?: ((id: string) => number) | undefined;
		/** Dragging the selected row by its grip (the Plan tab, plan-drag.svelte.ts), and what it draws. */
		drag?:
			| {
					make(g: TreeGeometry): RowDrag;
					Marks: Component<{ view: RowDragView | null; rowHeight: number }>;
			  }
			| undefined;
	}
	let {
		label,
		nodes,
		collapsed,
		errors,
		emptyText,
		ontoggle,
		onselect,
		onreveal,
		view,
		facts,
		actions,
		selected,
		mark,
		problems,
		drag,
	}: Props = $props();

	const rows = $derived(visibleRows(nodes, collapsed));
	const uid = $props.id();

	let scroller: HTMLDivElement | undefined = $state();
	let scrollTop = $state(0);
	let viewport = $state(0);
	let rowHeight = $state(36);
	/** Whether a rendered row has been measured: `rowHeight` is then the real one. */
	let measured = $state(false);
	let focusKey = $state<string | null>(untrack(() => view?.focus ?? null));
	let selectedKey = $state<string | null>(untrack(() => view?.selected ?? null));
	// The app's selection, when the host passes it: it can change while the tree is shown (an undo
	// that renames the selected task), and the highlight and the button follow it.
	$effect(() => {
		if (selected !== undefined) selectedKey = selected;
	});

	// Put back where the person was when the tree is mounted again, once the row height is known
	// (the spacers are sized by it, so an earlier offset would land on other rows).
	let restored = false;
	$effect(() => {
		if (!scroller || restored || !measured) return;
		restored = true;
		const top = untrack(() => view?.top ?? 0);
		if (top > 0) scroller.scrollTop = top;
		scrollTop = scroller.scrollTop;
	});

	const win = $derived(windowRows(rows.length, scrollTop, viewport, rowHeight));
	const shown = $derived(rows.slice(win.start, win.end));
	/**
	 * The row that is in the tab order: the focused one while it is rendered, else the first
	 * rendered row, so the tree always has a tab stop even when the focused row scrolled away.
	 */
	const tabKey = $derived(
		focusKey !== null && shown.some((r) => r.node.key === focusKey)
			? focusKey
			: (shown[0]?.node.key ?? null),
	);

	// Measure a row once there is one, since the height follows the pointer type and font size.
	$effect(() => {
		void shown.length;
		// Not the selected row, which its actions make higher than the others.
		const first =
			scroller?.querySelector<HTMLElement>('[role="treeitem"]:not(.open)') ??
			scroller?.querySelector<HTMLElement>('[role="treeitem"]');
		if (first && first.offsetHeight > 0) {
			untrack(() => {
				rowHeight = first.offsetHeight;
				measured = true;
			});
		}
	});

	/** The row whose actions are open, and how much higher they make it. */
	const openIndex = $derived(
		actions && selectedKey !== null ? rows.findIndex((r) => r.node.key === selectedKey) : -1,
	);
	let extra = $state(0);

	let tree: HTMLDivElement | undefined = $state();
	let droppedAt = -Infinity;
	const mover = $derived(
		drag?.make({
			rows: () => rows,
			rowHeight: () => rowHeight,
			gap: () => (openIndex < 0 ? null : { after: openIndex, px: extra }),
			top: () =>
				tree
					? tree.getBoundingClientRect().top + parseFloat(getComputedStyle(tree).paddingBlockStart)
					: 0,
			scroller: () => scroller,
			dropped: () => (droppedAt = performance.now()),
		}),
	);
	$effect(() => (scroller && mover ? mover.attach(scroller) : undefined));

	// A move of the selected task keeps its buttons under the finger: the list scrolls by as much as
	// the row moved, where it can. Only for a changed tree, not for a group folded above it, and not
	// after a drag: the row is where the finger put it.
	$effect.pre(() => {
		void nodes;
		untrack(() => {
			if (performance.now() - droppedAt < 2000) return;
			const top = openRow()?.getBoundingClientRect().top;
			if (top === undefined) return;
			void tick().then(() => {
				const now = openRow()?.getBoundingClientRect().top;
				if (scroller && now !== undefined && now !== top) scroller.scrollTop += now - top;
			});
		});
	});
	function openRow(): HTMLElement | null {
		return scroller?.querySelector<HTMLElement>('.row.open') ?? null;
	}

	function indexOfKey(key: string): number {
		return rows.findIndex((r) => r.node.key === key);
	}

	/** Moves the roving focus to a row, scrolling it into view first when it is not rendered. */
	async function focusRow(index: number): Promise<void> {
		const row = rows[index];
		if (!row || !scroller) return;
		focusKey = row.node.key;
		const top = index * rowHeight + (openIndex >= 0 && openIndex < index ? extra : 0);
		if (top < scroller.scrollTop) scroller.scrollTop = top;
		else if (top + rowHeight > scroller.scrollTop + scroller.clientHeight) {
			scroller.scrollTop = top + rowHeight - scroller.clientHeight;
		}
		scrollTop = scroller.scrollTop;
		await tick();
		const el = scroller.querySelector<HTMLElement>(`[data-key="${CSS.escape(row.node.key)}"]`);
		el?.focus({ preventScroll: true });
	}

	function select(row: OutlineRow): void {
		selectedKey = row.node.key;
		focusKey = row.node.key;
		if (view) {
			view.selected = selectedKey;
			view.focus = focusKey;
		}
		onselect(row.node);
		// Its actions open under it: they are brought into view when the row is the last one.
		if (actions) void tick().then(() => openRow()?.scrollIntoView({ block: 'nearest' }));
	}

	function onkeydown(event: KeyboardEvent, row: OutlineRow, index: number): void {
		// A key on the row's own button (Show in text) is the button's: it activates on Enter and Space.
		if (event.target !== event.currentTarget) return;
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		let handled = true;
		switch (event.key) {
			case 'ArrowDown':
				void focusRow(Math.min(rows.length - 1, index + 1));
				break;
			case 'ArrowUp':
				void focusRow(Math.max(0, index - 1));
				break;
			case 'Home':
				void focusRow(0);
				break;
			case 'End':
				void focusRow(rows.length - 1);
				break;
			case 'ArrowRight':
				if (row.expandable && !row.expanded) ontoggle(row.node.key);
				else if (row.expanded) void focusRow(index + 1);
				break;
			case 'ArrowLeft':
				if (row.expanded) ontoggle(row.node.key);
				else if (row.node.parent !== null) void focusRow(indexOfKey(row.node.parent));
				break;
			case 'Enter':
			case ' ':
				select(row);
				break;
			default:
				handled = false;
		}
		if (handled) event.preventDefault();
	}

	function onclick(event: MouseEvent, row: OutlineRow): void {
		if ((event.target as Element).closest('.reveal, .actions, .grip')) return;
		const twisty = (event.target as Element).closest('.twisty');
		focusKey = row.node.key;
		if (twisty && row.expandable) ontoggle(row.node.key);
		else select(row);
	}
</script>

{#if nodes.length === 0}
	<p class="empty">{emptyText}</p>
{:else}
	<div
		class="scroller"
		bind:this={scroller}
		bind:clientHeight={viewport}
		onscroll={() => {
			scrollTop = scroller?.scrollTop ?? 0;
			if (view) view.top = scrollTop;
		}}
	>
		<div role="tree" aria-label={label} class="tree" bind:this={tree}>
			{#if win.before > 0}<div
					aria-hidden="true"
					style:height="{win.before + (openIndex >= 0 && openIndex < win.start ? extra : 0)}px"
				></div>{/if}
			{#each shown as row, i (row.node.key)}
				{@const n = row.node}
				{@const errorCount = errors.get(n.key) ?? 0}
				{@const found = n.id !== null && problems ? problems(n.id) : 0}
				{@const reveal = !!onreveal && selectedKey === n.key}
				<!-- With the "Show in text" button the row is named by its own parts, so the button's name
				     is not read as part of the task's. -->
				<div
					role="treeitem"
					class="row"
					class:two={facts !== undefined}
					class:open={openIndex === win.start + i}
					class:selected={selectedKey === n.key}
					class:dragged={mover?.view?.dragged === n.key}
					data-key={n.key}
					aria-level={n.level}
					aria-posinset={n.posinset}
					aria-setsize={n.setsize}
					aria-expanded={row.expandable ? row.expanded : undefined}
					aria-selected={selectedKey === n.key}
					aria-labelledby={reveal
						? `${uid}-t${mark ? ` ${uid}-s` : ''}${n.textOnly ? ` ${uid}-x` : ''}${errorCount > 0 ? ` ${uid}-e` : ''}${actions ? ` ${uid}-d` : ''}${found > 0 && errorCount === 0 ? ` ${uid}-h` : ''}`
						: undefined}
					tabindex={tabKey === n.key ? 0 : -1}
					style:--indent="calc(var(--space-2) + {n.level - 1} * var(--space-4))"
					onclick={(e) => onclick(e, row)}
					onkeydown={(e) => onkeydown(e, row, win.start + i)}
				>
					<span class="twisty" aria-hidden="true">
						{#if row.expandable}<span class="chevron" class:open={row.expanded}
								><Icon name="chevronRight" size={14} /></span
							>{/if}
					</span>
					<span class="words" id={reveal ? `${uid}-t` : undefined}>
						<span class="text">
							{#if n.id === null}
								<span class="id written">{n.localId}</span>
								{#if n.name}<span class="name">{n.name}</span>{/if}
							{:else}
								<span class="name">{n.name ?? n.localId}</span>
								{#if n.name && n.name !== n.localId}<span class="id">{n.localId}</span>{/if}
							{/if}
						</span>
						{#if facts && n.id !== null}
							{@const f = facts(n.id)}
							<span class="facts">
								<span class="dates">{f.dates ?? strings.outline.notScheduled}</span>
								{#if f.size}<span>{f.size}</span>{/if}
								{#if f.complete !== null}
									<span class="done"
										><span class="meter" aria-hidden="true"
											><span style:inline-size="{f.complete}%"></span></span
										>{strings.outline.done(f.complete)}</span
									>
								{/if}
							</span>
						{/if}
					</span>
					{#if n.textOnly}
						<span class="badge" id={reveal ? `${uid}-x` : undefined}>
							{strings.outline.textOnly}<span class="sr-only">
								. {strings.outline.reason[n.textOnly]}</span
							>
						</span>
					{/if}
					{#if mark && n.id !== null}
						<!-- Empty, and then not drawn, for a task without one. -->
						<span class="noted" id={reveal ? `${uid}-s` : undefined}>{@render mark(n.id)}</span>
					{/if}
					{#if found > 0 && errorCount === 0}
						<span
							class="mark"
							id={reveal ? `${uid}-h` : undefined}
							title={strings.health.button(found)}
							><StatusGlyph kind="warning" size={14} /><span class="sr-only"
								>{strings.health.button(found)}</span
							></span
						>
					{/if}
					{#if errorCount > 0}
						<span class="badge error" id={reveal ? `${uid}-e` : undefined}
							>{strings.outline.errors(errorCount)}</span
						>
					{/if}
					{#if reveal}
						<!-- Tab reaches it from its own row only (the roving row is the tree's one stop). The
						     toast's words on purpose: the same action, "Show in text". -->
						<button
							class="reveal"
							aria-label={toastStrings.showInText}
							tabindex={focusKey === n.key ? 0 : -1}
							onclick={() => onreveal?.(n)}
						>
							<Icon name="code" size={18} />
						</button>
					{/if}
					{#if mover && reveal && n.id !== null}
						<span
							class="grip"
							aria-hidden="true"
							data-testid="plan-grip"
							onpointerdown={(e) => {
								if (e.button === 0) mover.down(e, n.key);
							}}><Icon name="grip" size={16} /></span
						>
					{/if}
					{#if actions && openIndex === win.start + i}
						<div class="actions" bind:offsetHeight={extra}>
							{@render actions(n, focusKey === n.key, `${uid}-d`)}
						</div>
					{/if}
				</div>
			{/each}
			{#if win.after > 0}<div
					aria-hidden="true"
					style:height="{win.after + (openIndex >= win.end ? extra : 0)}px"
				></div>{/if}
			{#if drag && mover}
				<div class="marks" aria-hidden="true"><drag.Marks view={mover.view} {rowHeight} /></div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.scroller {
		/* The rows above are spacers that change height as the window moves: anchoring to a row
		   would move the scroll with them. */
		overflow-anchor: none;
		overflow: auto;
		min-block-size: 0;
		flex: 1 1 auto;
	}
	.tree {
		position: relative;
		padding-block: var(--space-1) calc(var(--space-1) + var(--tree-inset, 0px));
	}
	.empty {
		margin: 0;
		padding: var(--space-2) var(--space-4);
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		block-size: var(--size-row);
		padding-inline: var(--indent) var(--space-2);
		cursor: pointer;
		white-space: nowrap;
		border-inline-start: 3px solid transparent;
	}
	/* A finger leaves its hover behind: a row it has just let go would look half selected. */
	@media (hover: hover) {
		.row:hover {
			background: var(--color-row-hover);
		}
	}
	/* Selection: a brass wash and a thin blued-steel edge (ADR-0009). */
	.row.selected {
		background: var(--color-row-selected);
		border-inline-start-color: var(--color-steel);
	}
	.chevron {
		display: inline-grid;
		transition: transform var(--motion-fast);
	}
	.chevron.open {
		transform: rotate(90deg);
	}
	.row:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
	}
	.twisty {
		flex: none;
		inline-size: 1.5rem;
		text-align: center;
		color: var(--color-text-muted);
	}
	.words {
		flex: 1 1 auto;
		min-inline-size: 0;
	}
	/* The Plan tab's rows: the name, then when, how big and how far along. */
	.row.two {
		block-size: 3.75rem;
	}
	/* The selected task's actions wrap under its words, as wide as the list whatever its level. */
	.row.open {
		flex-wrap: wrap;
		row-gap: 0;
		block-size: auto;
	}
	.row.open .words {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		justify-content: center;
		block-size: 3.75rem;
	}
	.mark,
	.noted {
		flex: none;
		display: grid;
	}
	.noted:empty {
		display: none;
	}
	.actions {
		flex: none;
		inline-size: calc(100% + var(--indent) + var(--space-2));
		margin-inline: calc(-1 * var(--indent)) calc(-1 * var(--space-2));
	}
	.facts {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		margin-block-start: 2px;
		overflow: hidden;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}
	/* On a narrow phone the meter gives way, not the words. */
	.done {
		display: inline-flex;
		min-inline-size: 0;
		align-items: center;
		gap: var(--space-2);
	}
	.meter {
		flex: 0 1 2.5rem;
		min-inline-size: 0;
		block-size: 5px;
		border-radius: var(--radius-pill);
		background: var(--color-border-strong);
		overflow: hidden;
	}
	/* The selected row has its own buttons beside the words: the number says it without the meter. */
	.row.open .facts {
		gap: var(--space-2);
	}
	.row.open .meter {
		display: none;
	}
	.meter span {
		display: block;
		block-size: 100%;
		background: var(--color-accent);
	}
	.text {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		overflow: hidden;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: var(--text-sm);
	}
	.id {
		flex: none;
		color: var(--color-text-muted);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
	}
	.id.written {
		color: var(--color-text);
	}
	.badge {
		flex: none;
		padding: 0 var(--space-2);
		border-radius: var(--radius-pill);
		background: var(--color-badge-bg);
		color: var(--color-badge-text);
		font-size: var(--text-xs);
		line-height: 1.4rem;
	}
	.badge.error {
		background: transparent;
		border: 1px solid var(--color-diagnostic-error);
		color: var(--color-diagnostic-error);
	}
	/* The row's own action: the whole tap size, on the row's trailing edge. */
	.reveal {
		flex: none;
		align-self: stretch;
		display: grid;
		place-items: center;
		min-inline-size: var(--size-tap);
		margin-inline-end: calc(var(--space-2) * -1);
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
	}
	/* The global ring (layouts/Base.astro), inset: the scroller would clip it. */
	.reveal:focus-visible {
		outline-offset: -3px;
	}
	.grip {
		flex: none;
		align-self: stretch;
		display: grid;
		place-items: center;
		min-inline-size: var(--size-tap);
		margin-inline-end: calc(var(--space-2) * -1);
		color: var(--color-text-muted);
		cursor: grab;
		touch-action: pan-y;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.row.dragged {
		opacity: 0.55;
	}
	.marks {
		position: absolute;
		inset-block-start: var(--space-1);
		inset-inline: 0;
	}
	@media (prefers-reduced-motion: no-preference) {
		.row {
			transition: background-color var(--motion-fast);
		}
	}
</style>
