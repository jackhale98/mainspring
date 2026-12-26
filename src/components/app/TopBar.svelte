<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The top bar (phase-1.md 8.1; phase-2.md 9; ADR-0009; ADR-0025 #2), on the recessed canvas, not in
	a panel. On a desktop and a tablet, left to right: the plan's name, which opens the plan chooser,
	where it is kept (SyncStatus), undo and redo; then at the right the plan's status with its finish
	date (StatusButton: its card holds what the footer said), what has to be seen without a press (the
	problem counts, Try again, a new version) and the mode switch. The bar on the left (SideBar) has the
	mark, the views, Health and Settings. It answers to its own width (a container query), not the
	window's: a narrow one keeps the icons.
	A phone has its own header, in two rows (user, 2026-12-22): the plan's name across the top, in the
	text face and up to two lines, with a small button to switch plans (the whole row is the target);
	under it the finish date, the sync status control, the project button, undo and redo (always visible; a press and hold on Undo
	opens the History sheet) and the status button (the plan's state as a shape; it opens the status,
	the History row, the Appearance choice, and the engine
	details, and carries a pip when a new version is out); its tab bar replaces the mode switch.
	The plan chip opens the plan chooser (T15): a popover on a desktop, a bottom sheet on a tablet and a phone (user, 2026-11-30).
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import type { LayoutKind } from '../../lib/state/layout.svelte';
	import type { ThemeState } from '../../lib/state/theme.svelte';
	import type { ViewMode } from '../../lib/state/view-mode';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
	import { formatFinish } from '../../lib/schedule/finish';
	import { strings } from '../../lib/strings';
	import HealthButton from '../health/HealthButton.svelte';
	import Icon from '../Icon.svelte';
	import LazyMount from './LazyMount.svelte';
	import ModeSwitch from './ModeSwitch.svelte';
	import PlanChip from './PlanChip.svelte';
	import StatusButton from './StatusButton.svelte';
	import SyncStatus from '../sync/SyncStatus.svelte';
	import UndoRedo from './UndoRedo.svelte';

	interface Props {
		app: AppState;
		theme: ThemeState;
		layout: LayoutKind;
		mode: ViewMode;
		onmode: (mode: ViewMode) => void;
		/** Whether a newer build is deployed (ADR-0012); the phone's status button shows it. */
		updates?: AppUpdates | undefined;
	}
	let { app, theme, layout, mode, onmode, updates }: Props = $props();

	const phone = $derived(layout === 'phone');
	const compared = $derived(app.scenarios.list.length + app.scenarios.baselines.length > 1);
	/** The finish day; the time of day is in the status card. Null before the first good schedule. */
	const finish = $derived(
		app.status?.finish && app.run?.finish
			? formatFinish(app.run.finish, undefined, { dateStyle: 'medium' })
			: null,
	);
</script>

<!-- Only a plan with more than one scenario, or with a baseline, has it. -->
{#snippet scenario()}
	{#if compared}
		<LazyMount
			when
			load={() => import('../scenarios/ScenarioChip.svelte')}
			props={phone ? { app, finish: finish ?? '', outdated: app.status?.outdated } : { app }}
		/>
	{/if}
{/snippet}

<header class="topbar" data-layout={layout}>
	{#if phone}
		<h1 class="sr-only">{strings.appName}</h1>
		<div class="title"><PlanChip {app} title sheet /><HealthButton {app} /></div>
		{#if compared}
			<!-- The day belongs to the scenario on screen: its name takes the place of "Finish". -->
			<div class="scenario">{@render scenario()}</div>
		{:else}
			<p class="finish" class:outdated={app.status?.outdated} data-testid="topbar-finish">
				{#if finish !== null}
					<span class="key">{strings.status.finish}</span>
					<time datetime={app.run?.finish?.date}>{finish}</time>
				{:else}
					<span class="key">{app.status?.label ?? strings.status.engineStarting}</span>
				{/if}
			</p>
		{/if}
		<SyncStatus {app} sheet />
		<button
			type="button"
			class="project-button"
			data-testid="settings-button"
			aria-haspopup="dialog"
			title={strings.inspector.openProject}
			onclick={() => (app.inspector.projectOpen = true)}
		>
			<Icon name="sliders" size={17} />
			<span class="sr-only">{strings.inspector.projectSettings}</span>
		</button>
		<UndoRedo {app} phone />
		<StatusButton {app} {updates} {theme} phone />
		<LazyMount
			when={app.historyOpen}
			load={() => import('./HistorySheet.svelte')}
			props={{ app }}
			onfail={() => app.edits?.say(strings.keep.loadFailed, true)}
		/>
	{:else}
		<div class="plan"><PlanChip {app} sheet={layout === 'tablet'} /></div>
		{@render scenario()}
		<SyncStatus {app} sheet={layout === 'tablet'} />
		<UndoRedo {app} />
		<StatusButton {app} {updates} />
		<ModeSwitch {mode} {onmode} />
	{/if}
</header>

<style>
	.topbar {
		container: topbar / inline-size;
		display: flex;
		align-items: center;
		gap: 10px;
		min-block-size: var(--size-topbar);
	}
	/* Two rows: the plan's name, then the controls. --size-topbar (tokens.css) is their height. */
	.topbar[data-layout='phone'] {
		flex-wrap: wrap;
		align-content: center;
		gap: 2px 6px;
		padding: env(safe-area-inset-top) 10px 4px;
	}
	/* What is short of room is the plan's name, which ellipsises. */
	.plan {
		min-inline-size: 0;
		flex: 0 1 auto;
	}
	.title {
		display: flex;
		gap: var(--space-2);
		flex: 1 0 100%;
		min-inline-size: 0;
	}
	.scenario {
		flex: 1 1 0;
		min-inline-size: 0;
	}
	/* Fills the row beside the controls: the label over the day, or what the scheduler is doing. */
	.finish {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		min-inline-size: 0;
		margin: 0;
		font-size: 13px;
		font-weight: 600;
		line-height: 1.25;
		white-space: nowrap;
	}
	.finish .key {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 400;
		white-space: normal;
	}
	.finish.outdated time {
		color: var(--color-text-muted);
		font-style: italic;
	}
	.project-button {
		display: inline-flex;
		/* Never squeezed below the control size: on a phone the plan's name shrinks instead (10.3). */
		flex: none;
		align-items: center;
		justify-content: center;
		inline-size: var(--size-control);
		block-size: var(--size-control);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
		color: var(--color-text);
		cursor: pointer;
	}
	.project-button:hover {
		background: var(--color-row-hover);
	}
	@media (max-width: 374px) {
		.finish {
			font-size: var(--text-label);
			letter-spacing: -0.01em;
		}
	}
	/* The narrowest phones have no room for the date: the controls spread over the row, and the
	   status card says it. */
	@media (max-width: 349px) {
		.topbar[data-layout='phone'] {
			justify-content: space-between;
		}
		.finish {
			display: none;
		}
	}
</style>
