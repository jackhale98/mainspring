<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Where the details live (phase-2.md 9.2, 9.3; polish item 8; ADR-0025 #3). On a desktop they are a
	side panel, 376 px, that is there only while it has something to say: it opens when something is
	selected in a view, or with Plan health, and its close button (or `D`) gives the space back to the
	view until the next selection. It docks beside the view while that keeps room (`dock`, decided by
	App from the width the view would have). When it would not (a Split that is narrow, or a divider
	dragged far), the panel is a non-modal drawer over the view's right edge, taking no width from the
	editor; Escape closes that one. On a tablet or a phone the details are a
	bottom sheet over the Gantt at half height, which can be dragged to full height; on a phone it
	ends above the tab bar and carries a small status chip, since it hides the status strip. The
	sheet is not modal: the chart behind stays usable, and the selected row is scrolled above it
	(WCAG 2.4.11). A tap on a task opens the details without taking the focus; Enter on a row
	opens them and moves the focus into the first field, and Escape returns it to the row.

	Settings (the plan's and this browser's, SettingsPanel.svelte) have the same panel on a desktop, a
	sheet of their own on a tablet, and two modal sheets on a phone; the show-source sheet is a modal bottom sheet. They open from the top bar, the
	details and the toasts. Nothing here changes the plan: the fields go through the edit
	dispatcher (lib/inspector/actions.ts).
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { InspectorActions } from '../../lib/inspector/actions';
	import { focusRow, keepRowClear } from '../../lib/inspector/focus';
	import type { AppState } from '../../lib/state/app.svelte';
	import { appKeys } from '../../lib/state/app-keys.svelte';
	import type { LayoutKind } from '../../lib/state/layout.svelte';
	import type { ThemeState } from '../../lib/state/theme.svelte';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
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
		/** For Settings: the theme, and this app's build (ADR-0012). */
		theme: ThemeState;
		updates?: AppUpdates | undefined;
		layout: LayoutKind;
		/** Whether a desktop has the room to dock the panel (otherwise it is a drawer). */
		dock: boolean;
		/** A view that has details is on screen (not the Text mode, not the phone's Text tab). */
		active: boolean;
		/** The People area is on screen: its views may have a cell's details for the panel. */
		people: boolean;
		/** Shows a range in the text: the shell switches the mode, then reveals it. */
		onshowtext: (at: SourceRange) => void;
		/** Opens the Calendar with a person (their details' "Add leave"): the shell's. */
		onshowcalendar?: (resource: ResourceId) => void;
	}
	let { app, theme, updates, layout, dock, active, people, onshowtext, onshowcalendar }: Props =
		$props();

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
	const inspector = $derived(app.inspector);
	/** A person is selected (and no link): the details are theirs, and a row of the people table has the focus. */
	const person = $derived(
		!inspector.link && app.selection.current?.kind === 'resource' ? app.selection.current.id : null,
	);
	const selected = $derived(
		inspector.link !== null || app.selectedTask !== null || person !== null,
	);
	/** A cell of the workload: its view draws the details and closes them. */
	const cell = $derived(desktop && people ? inspector.cell : null);
	/** A desktop's panel: the details of what is selected, or plan health (its other tab). */
	const details = $derived((active && inspector.sheet && selected) || cell !== null);
	/** Settings has the panel (a tablet: a sheet of its own) until something is selected or it is closed. */
	const settings = $derived(layout !== 'phone' && inspector.projectOpen);
	/** What moved between two scenarios has the panel, until it is closed or the details are asked for. */
	const moved = $derived(desktop && app.scenarios.open && !settings);
	const open = $derived(desktop && (details || health.open || settings || moved));
	const tabs = $derived((cell !== null || (active && selected)) && !settings && !moved);
	const drawer = $derived(open && !dock);
	const title = $derived(
		settings
			? strings.panels.settings
			: moved
				? strings.panels.moved
				: cell !== null
					? strings.people.view.workload
					: inspector.link
						? S.linkTitle
						: person !== null || (inspector.peopleView && app.selectedTask === null)
							? S.personTitle
							: S.taskTitle,
	);
	const hide = $derived(
		settings
			? strings.panels.settingsClose
			: moved
				? strings.panels.movedClose
				: health.open
					? strings.health.close
					: S.hidePanel,
	);
	/** The row the focus goes back to: the task's, a link's successor's, or the person's. */
	const rowKey = $derived(app.selectedRow ?? (person === null ? null : `resource:${person}`));
	let body: HTMLElement | undefined = $state();

	$effect.pre(() => {
		inspector.settingsPanel = layout !== 'phone';
		inspector.panel = desktop;
	});
	// A cell pressed while Health, Settings or the list of what moved has the panel: its details take it.
	let pressed = untrack(() => app.inspector.cellPressed);
	$effect(() => {
		const n = inspector.cellPressed;
		if (n === pressed) return;
		pressed = n;
		if (!desktop) return;
		untrack(() => {
			health.hide();
			app.scenarios.open = false;
			if (inspector.settingsPanel) inspector.projectOpen = false;
		});
	});
	// A phone turned or a window widened with its sheet of settings open: the panel takes over.
	$effect(() => {
		if (layout === 'phone' || !app.settingsOpen) return;
		untrack(() => {
			app.settingsOpen = false;
			app.openSettings();
		});
	});
	// Health and Settings share the panel: the one asked for last has it.
	$effect(() => {
		if (settings) untrack(() => health.hide());
	});
	$effect(() => {
		if (health.open) untrack(() => inspector.settingsPanel && (inspector.projectOpen = false));
	});
	// The list of what moved, too, and it takes the panel from both.
	$effect(() => {
		if (app.scenarios.open)
			untrack(() => {
				health.hide();
				if (inspector.settingsPanel) inspector.projectOpen = false;
			});
	});
	$effect(() => {
		if (health.open || settings) untrack(() => (app.scenarios.open = false));
	});
	const sheetFailed = () => app.edits?.say(strings.keep.loadFailed, true);
	function movedFailed(): void {
		app.scenarios.open = false;
		sheetFailed();
	}
	/** Settings closes; what was open before it is there again. The focus goes back to its button. */
	function closeSettings(): void {
		inspector.projectOpen = false;
		document.querySelector<HTMLElement>('[data-testid="settings-button"]')?.focus();
	}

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
				'input:enabled, select:enabled, textarea:enabled, button:enabled, summary',
			);
			if (!first && frames++ < 120) {
				requestAnimationFrame(focusFirst);
				return;
			}
			first?.focus();
			// A new task's name: selected, so typing replaces "New task".
			if (
				inspector.selectOnFocus &&
				(first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement)
			)
				first.select();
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

	/** Whether the details, or plan health, are on screen in some form (`D` closes them then). */
	export function isOpen(): boolean {
		return (
			open ||
			health.open ||
			settings ||
			app.scenarios.open ||
			(active && inspector.sheet && selected)
		);
	}

	/** Closes them, whichever tab shows. A focus that was in them goes back to the row, or to Health's button. */
	export function close(): void {
		const at = document.activeElement;
		const inside = at?.closest('[data-testid="inspector"], dialog[open]') != null;
		const button = settings ? 'settings-button' : 'health-button';
		const shown = health.open || settings || moved ? null : cell;
		health.hide();
		if (settings) inspector.projectOpen = false;
		// The view gives the focus back to the cell.
		if (cell) cell.close(inside && shown !== null);
		if (shown) return inspector.hide();
		if (moved) {
			app.scenarios.open = false;
			document.querySelector<HTMLElement>('[data-testid="scenario-chip"]')?.focus();
			return;
		}
		inspector.hide();
		if (inside && !focusRow(rowKey))
			document.querySelector<HTMLElement>(`[data-testid="${button}"]`)?.focus();
	}

	/** Escape in the panel or the drawer gives the focus back to the row (the sheet does it itself). */
	function onkeydown(e: KeyboardEvent): void {
		if (e.key !== 'Escape' || e.defaultPrevented) return;
		e.preventDefault();
		if (settings) closeSettings();
		else if (drawer || moved) close();
		else focusRow(rowKey);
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

{#snippet settingsBody()}
	<LazyMount
		when
		load={() => import('./SettingsPanel.svelte')}
		props={{ theme, updates }}
		onfail={() => {
			inspector.projectOpen = false;
			sheetFailed();
		}}
	/>
{/snippet}

{#snippet movedBody()}
	<LazyMount
		when
		load={() => import('../scenarios/VarianceList.svelte')}
		props={{ app }}
		onfail={movedFailed}
	/>
{/snippet}

{#snippet panel()}
	<!-- What is selected says its own name in the details, so the tabs are the panel's head. -->
	<header>
		{#if tabs}
			<HealthTabs {app} panel="inspector-panel" />
		{/if}
		<h2 class:sr-only={tabs && (health.open || inspector.link === null)}>
			{health.open && !settings && !moved ? strings.health.title : title}
		</h2>
		<button
			type="button"
			class="toggle"
			title="{hide}{appKeys.hint('details')}"
			onclick={settings ? closeSettings : close}
		>
			<Icon name="close" size={16} />
			<span class="sr-only">{hide}</span>
		</button>
	</header>
	<div
		class="scroll"
		id="inspector-panel"
		role={tabs ? 'tabpanel' : undefined}
		aria-labelledby={tabs ? `inspector-panel-tab-${health.open ? 'health' : 'details'}` : undefined}
	>
		{#if cell}
			<div class="pane" hidden={health.open || settings || moved}>{@render cell.body()}</div>
		{:else if active && selected}
			<div class="pane" hidden={health.open || settings || moved}>
				{@render content()}
			</div>
		{/if}
		{#if settings}
			{@render settingsBody()}
		{:else if moved}
			{@render movedBody()}
		{:else if health.open}
			<HealthHost {app} />
		{/if}
	</div>
{/snippet}

{#if open}
	<!-- Escape in the panel returns the focus to the row; the aside is not itself interactive. -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<aside
		class="panel"
		class:drawer
		aria-label={settings || moved ? title : health.open ? strings.health.title : S.panel}
		data-testid="inspector"
		data-drawer={drawer ? '' : undefined}
		{onkeydown}
	>
		{@render panel()}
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
{#if !desktop}
	<LazyMount
		when={app.scenarios.open}
		load={() => import('../scenarios/VarianceSheet.svelte')}
		props={{ app }}
		onfail={movedFailed}
	/>
{/if}
{#if layout === 'phone'}
	<LazyMount
		when={inspector.projectOpen}
		load={() => import('./ProjectSheet.svelte')}
		props={{}}
		onfail={sheetFailed}
	/>
{:else if !desktop}
	<Sheet
		open={settings}
		side="bottom"
		title={strings.panels.settings}
		onclose={() => (inspector.projectOpen = false)}
	>
		{#if settings}{@render settingsBody()}{/if}
	</Sheet>
{/if}
<LazyMount
	when={app.inspector.source !== null}
	load={() => import('./SourceSheet.svelte')}
	props={{}}
	onfail={sheetFailed}
/>
<LazyMount
	when={app.inspector.moving !== null}
	load={() => import('./MoveFileSheet.svelte')}
	props={{}}
	onfail={sheetFailed}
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
	/* Over the view's right edge: the editor keeps its width. Only Split has too little room to dock it, and
	   there it stays under the Gantt's toolbar (49px), whose picture controls end on the right. */
	.panel.drawer {
		position: absolute;
		inset-block: 53px 0;
		inset-inline-end: 0;
		z-index: 10;
		box-shadow: var(--shadow-dock);
	}
	.pane[hidden] {
		display: none;
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 49px;
		padding-inline: var(--space-4) var(--space-3);
		border-block-end: 1px solid var(--color-border);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-lg);
		font-weight: 400;
	}
	.toggle {
		margin-inline-start: auto;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		inline-size: var(--size-control);
		block-size: var(--size-control);
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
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
	.sr-only,
	h2.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
