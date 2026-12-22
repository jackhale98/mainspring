<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Where the details live (phase-2.md 9.2, 9.3; polish item 8). On a desktop they are a side panel,
	320 px, collapsible, docked next to the Gantt in Split and Visual while the chart keeps room
	(`dock`, decided by App from the width the chart would have). When it would not (a Split that
	is narrow, or a divider dragged far), the panel is a 44 px rail with the Details toggle, and a
	click on a task opens the details as a non-modal drawer over the chart's right edge, taking
	no width from the editor; Escape or the toggle closes it. On a tablet or a phone they are a
	bottom sheet over the Gantt at half height, which can be dragged to full height; on a phone it
	ends above the tab bar and carries a small status chip, since it hides the status strip. The
	sheet is not modal: the chart behind stays usable, and the selected row is scrolled above it
	(WCAG 2.4.11). A tap on a task opens the details without taking the focus; Enter on a row
	opens them and moves the focus into the first field, and Escape returns it to the row.

	The project settings are a dropdown under their button on a desktop, and a modal bottom sheet on a
	tablet or a phone; the show-source sheet is a modal bottom sheet. They open from the top bar, the
	details and the toasts. Nothing here changes the plan: the fields go through the edit
	dispatcher (lib/inspector/actions.ts).
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { InspectorActions } from '../../lib/inspector/actions';
	import { focusRow, keepRowClear } from '../../lib/inspector/focus';
	import type { AppState } from '../../lib/state/app.svelte';
	import type { LayoutKind } from '../../lib/state/layout.svelte';
	import { inspectorStrings as S, strings } from '../../lib/strings';
	import type { ResourceId, SourceRange } from '../../lib/tjp/index';
	import HealthHost from '../health/HealthHost.svelte';
	import HealthTabs from '../health/HealthTabs.svelte';
	import Icon from '../Icon.svelte';
	import Sheet from '../Sheet.svelte';
	import { setInspector } from './context';
	import InspectorBody from './InspectorBody.svelte';
	import SheetStatus from './SheetStatus.svelte';
	import LazyMount from '../app/LazyMount.svelte';

	interface Props {
		app: AppState;
		layout: LayoutKind;
		/** Whether a desktop has the room to dock the panel (otherwise a rail and a drawer). */
		dock: boolean;
		/** The room for the panel has been measured (before that, `dock` is only a guess). */
		measured?: boolean;
		/** The Gantt is on screen (not the Text mode, not the phone's Text tab). */
		active: boolean;
		/** Shows a range in the text: the shell switches the mode, then reveals it. */
		onshowtext: (at: SourceRange) => void;
		/** Opens the Calendar with a person (their details' "Add leave"): the shell's. */
		onshowcalendar?: (resource: ResourceId) => void;
	}
	let { app, layout, dock, measured = true, active, onshowtext, onshowcalendar }: Props = $props();

	// The app is one object for the life of the shell; the closures read it live.
	// svelte-ignore state_referenced_locally
	const actions = new InspectorActions({
		edits: () => app.edits,
		view: () => app.inspector.view,
	});
	// svelte-ignore state_referenced_locally
	setInspector({
		app,
		actions,
		get short() {
			return !desktop;
		},
		showInText: (at) => onshowtext(at),
		openTask: (id) => app.selectTask(`task:${id}`),
		openLink: (pred, succ) => app.inspector.showLink(pred, succ),
		showCalendar: (resource) => onshowcalendar?.(resource),
	});

	const desktop = $derived(layout === 'desktop');
	const health = $derived(app.health);
	// Plan health is the panel's second tab (phase-3.md 9.2). A request to show it (the Health button,
	// a tab) opens a collapsed panel, or the drawer where the chart has no room to dock one; a close
	// the person made is not undone by anything else, so only a new request counts.
	let seenHealth = untrack(() => app.health.serial);
	$effect(() => {
		const n = app.health.serial;
		if (n === seenHealth) return;
		seenHealth = n;
		untrack(() => {
			if (!desktop || !active) return;
			if (dock) inspector.collapsed = false;
			else inspector.sheet = true;
		});
	});
	/** Docked: the panel takes its 320 px. Otherwise a rail, and a drawer when asked for. */
	const docked = $derived(desktop && dock && !app.inspector.collapsed);
	/** The drawer over the chart: asked for by a click or Enter, while there is no room to dock. */
	const drawer = $derived(desktop && !dock && app.inspector.sheet);
	const inspector = $derived(app.inspector);
	/** A person is selected (and no link): the details are theirs, and a row of the people table has the focus. */
	const person = $derived(
		!inspector.link && app.selection.current?.kind === 'resource' ? app.selection.current.id : null,
	);
	const title = $derived(
		inspector.link
			? S.linkTitle
			: person !== null || (inspector.peopleView && app.selectedTask === null)
				? S.personTitle
				: S.taskTitle,
	);
	/** The row the focus goes back to: the task's, a link's successor's, or the person's. */
	const rowKey = $derived(app.selectedRow ?? (person === null ? null : `resource:${person}`));
	let body: HTMLElement | undefined = $state();

	// Enter on a row: the focus goes to the first field once the details are on screen.
	let seen = untrack(() => app.inspector.focusNonce);
	$effect(() => {
		const n = inspector.focusNonce;
		if (n === seen) return;
		seen = n;
		// The details are asked to take the focus (Enter on a row, Add task): they have to be the tab that
		// shows, or the focus would go to a hidden field and be lost (ADR-0013 "name focused").
		untrack(() => app.health.hide());
		// A person's details are a lazy chunk (ResourcePanel.svelte): when it is not mounted yet the
		// first field does not exist, so look for it for a moment (about 2 s of frames) before giving up.
		let frames = 0;
		const focusFirst = (): void => {
			const first = body?.querySelector<HTMLElement>(
				'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])',
			);
			if (!first && frames++ < 120) {
				requestAnimationFrame(focusFirst);
				return;
			}
			first?.focus();
			// A new task's name: selected, so typing replaces "New task".
			if (inspector.selectOnFocus && first instanceof HTMLInputElement) first.select();
			inspector.selectOnFocus = false;
		};
		void tick().then(() => requestAnimationFrame(focusFirst));
	});

	// The selected row stays above the sheet (WCAG 2.4.11), as the sheet opens, grows or the
	// selection changes.
	$effect(() => {
		const key = rowKey;
		const h = inspector.sheetHeight;
		if (!desktop && h > 0) void tick().then(() => keepRowClear(key, h));
	});

	// The panel never closes because of a resize: when the room for docking goes while the panel was
	// docked on screen, an open panel becomes the open drawer and a collapsed one stays a closed
	// rail (`sheet` may be stale from a click while docked), once. Only a change seen on screen
	// counts: before the first measure `dock` is a guess, and a Gantt that was not on screen (the
	// Text mode) had no panel to lose, so neither opens a drawer unasked. Going back to docked is
	// the other way: the docked panel shows unless it was collapsed.
	let couldDock = false;
	$effect(() => {
		const could = measured && active && desktop && dock;
		const lost = measured && active && desktop && !dock;
		untrack(() => {
			if (couldDock && lost) inspector.sheet = !inspector.collapsed;
		});
		couldDock = could;
	});

	/** Escape in the panel or the drawer gives the focus back to the row (the sheet does it itself). */
	function onkeydown(e: KeyboardEvent): void {
		if (e.key !== 'Escape' || e.defaultPrevented) return;
		e.preventDefault();
		if (drawer) {
			health.hide();
			inspector.hide();
		}
		focusRow(rowKey);
	}

	/** The rail's toggle: dock the panel again, or open and close the drawer. */
	function toggleRail(): void {
		if (dock) inspector.collapsed = false;
		else if (inspector.sheet) inspector.hide();
		else inspector.show();
	}
</script>

{#snippet content()}
	<div class="body" bind:this={body}>
		<!-- A read-only tab (another tab has the plan): every field and button of the details is off. -->
		<fieldset class="edits" disabled={app.readOnly}>
			<InspectorBody />
		</fieldset>
	</div>
{/snippet}

{#snippet panel()}
	<header>
		<h2>{health.open ? strings.health.title : title}</h2>
		<button
			type="button"
			class="toggle"
			aria-expanded="true"
			title={S.hidePanel}
			onclick={() => {
				// What hides the panel hides the Health tab in it: the Health button opens it again in one press.
				health.hide();
				if (dock) inspector.collapsed = true;
				else inspector.hide();
			}}
		>
			<Icon name="close" size={16} />
			<span class="sr-only">{S.hidePanel}</span>
		</button>
	</header>
	<HealthTabs {app} panel="inspector-panel" />
	<div
		class="scroll"
		id="inspector-panel"
		role="tabpanel"
		aria-labelledby="inspector-panel-tab-{health.open ? 'health' : 'details'}"
	>
		<div class="pane" hidden={health.open}>
			{@render content()}
		</div>
		{#if health.open}<HealthHost {app} />{/if}
	</div>
{/snippet}

{#if desktop && active}
	{#if docked}
		<!-- Escape in the panel returns the focus to the row; the aside is not itself interactive. -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<aside
			class="panel"
			aria-label={health.open ? strings.health.title : S.panel}
			data-testid="inspector"
			{onkeydown}
		>
			{@render panel()}
		</aside>
	{:else}
		<div class="rail">
			<button
				type="button"
				class="toggle"
				aria-expanded={drawer}
				title={drawer ? S.hidePanel : S.showPanel}
				onclick={toggleRail}
			>
				<Icon name="panel" size={17} />
				<span class="sr-only">{drawer ? S.hidePanel : S.showPanel}</span>
			</button>
		</div>
		{#if drawer}
			<!-- Escape in the drawer closes it; the aside is not itself interactive. -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<aside
				class="panel drawer"
				aria-label={health.open ? strings.health.title : S.panel}
				data-testid="inspector"
				data-drawer
				{onkeydown}
			>
				{@render panel()}
			</aside>
		{/if}
	{/if}
{:else if desktop && health.open}
	<!-- A view without details (the heatmap, the calendar): the health panel alone, over the chart's edge. -->
	<aside class="panel health-only" aria-label={strings.health.title} data-testid="health-drawer">
		<header>
			<h2>{strings.health.title}</h2>
			<button
				type="button"
				class="toggle"
				title={strings.health.close}
				onclick={() => health.hide()}
			>
				<Icon name="close" size={16} />
				<span class="sr-only">{strings.health.close}</span>
			</button>
		</header>
		<div class="scroll"><HealthHost {app} /></div>
	</aside>
{:else if !desktop}
	<!-- On a phone the half height gives the top bar's second row (2.125rem) back to the chart, so that two
	     of its rows can still be reached above the details. -->
	<Sheet
		open={active && inspector.sheet}
		side="bottom"
		modal={false}
		{title}
		closeLabel={S.close}
		detent={inspector.detent}
		--half-less={layout === 'phone' ? '2.125rem' : '0px'}
		focusOnOpen={false}
		ondetent={(d) => (inspector.detent = d)}
		onheight={(h) => (inspector.sheetHeight = h)}
		onreturn={() => focusRow(rowKey)}
		onclose={() => inspector.hide()}
	>
		{#snippet actions()}
			{#if layout === 'phone'}<SheetStatus {app} />{/if}
		{/snippet}
		{@render content()}
	</Sheet>
{/if}
<LazyMount
	when={app.inspector.projectOpen}
	load={() => import('./ProjectSheet.svelte')}
	props={{ sheet: !desktop }}
/>
<LazyMount
	when={app.inspector.source !== null}
	load={() => import('./SourceSheet.svelte')}
	props={{}}
/>
<LazyMount
	when={app.inspector.moving !== null}
	load={() => import('./MoveFileSheet.svelte')}
	props={{}}
/>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		inline-size: var(--size-inspector);
		min-block-size: 0;
		overflow: hidden;
		border-radius: var(--radius-panel);
		background: var(--color-surface);
		box-shadow: var(--shadow-panel);
	}
	/* Over the chart's right edge, beside the rail: the editor keeps its width. */
	.panel.drawer {
		position: absolute;
		inset-block: 0;
		inset-inline-end: calc(var(--size-rail) + var(--gap-panel));
		z-index: 10;
		box-shadow: var(--shadow-dock);
	}
	.panel.health-only {
		position: absolute;
		inset-block: 0;
		inset-inline-end: 0;
		z-index: 10;
		box-shadow: var(--shadow-dock);
	}
	.pane[hidden] {
		display: none;
	}
	.rail {
		display: flex;
		flex-direction: column;
		align-items: center;
		flex: none;
		inline-size: var(--size-rail);
		padding: var(--space-2) 0;
		border-radius: var(--radius-panel);
		background: var(--color-surface);
		box-shadow: var(--shadow-panel);
		align-self: start;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3) var(--space-2) var(--space-4);
		border-block-end: 1px solid var(--color-border);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-lg);
		font-weight: 400;
	}
	.toggle {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		inline-size: var(--size-control);
		block-size: var(--size-control);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		cursor: pointer;
	}
	.toggle:hover {
		background: var(--color-row-hover);
	}
	.toggle:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	.scroll {
		flex: 1 1 0;
		min-block-size: 0;
		overflow: auto;
		overscroll-behavior: contain;
		padding: var(--space-3) var(--space-4) var(--space-6);
	}
	.edits {
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
