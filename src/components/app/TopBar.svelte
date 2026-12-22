<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The top bar (phase-1.md 8.1; phase-2.md 9; ADR-0009), on the recessed canvas, not in a panel.
	Left to right: the outline button where the outline is a drawer, the brass mark and the serif
	wordmark, the plan chip, undo and redo, the centred mode switch, the engine pill and the theme
	toggle. It answers to its own width (a container query), not the window's: below 900 px the
	mode switch keeps icons and the active label, the engine pill shrinks to its dot and the
	wordmark goes. A phone has its own header, in two rows (user, 2026-12-22): the plan's name across the top, in the
	text face and up to two lines, with a small button to switch plans (the whole row is the target);
	under it the finish date, the sync status control, the project button, undo and redo (always visible; a press and hold on Undo
	opens the History sheet) and the status button (the plan's state as a shape; it opens the status,
	the History row, the Appearance choice that replaces the theme toggle here, and the engine
	details, and carries a pip when a new version is out); its tab bar replaces the mode switch.
	A desktop and a tablet have the Health button (the finding count; phase-3.md 9.1) before the
	engine pill: a phone's way to plan health is a row in the status button's card.
	The plan chip opens the plan chooser (T15): a popover on a desktop, a bottom sheet on a tablet and a phone (user, 2026-11-30).
	The sync status control (T14; components/sync/SyncStatus.svelte) sits after the plan chip on every
	layout: icon and label where the bar is 1360 px or wider, the icon alone under that and on a phone;
	its panel is a popover on a desktop and a bottom sheet on a tablet and a phone.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import type { LayoutKind } from '../../lib/state/layout.svelte';
	import type { ThemeState } from '../../lib/state/theme.svelte';
	import type { ViewMode } from '../../lib/state/view-mode';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
	import { PROJECT_POPOVER } from '../../lib/state/inspector.svelte';
	import { formatFinish } from '../../lib/schedule/finish';
	import { strings } from '../../lib/strings';
	import HealthButton from '../health/HealthButton.svelte';
	import Icon from '../Icon.svelte';
	import EngineStatus from './EngineStatus.svelte';
	import LazyMount from './LazyMount.svelte';
	import Mark from './Mark.svelte';
	import ModeSwitch from './ModeSwitch.svelte';
	import PlanChip from './PlanChip.svelte';
	import StatusButton from './StatusButton.svelte';
	import SyncStatus from '../sync/SyncStatus.svelte';
	import ThemeToggle from './ThemeToggle.svelte';
	import UndoRedo from './UndoRedo.svelte';

	interface Props {
		app: AppState;
		theme: ThemeState;
		layout: LayoutKind;
		mode: ViewMode;
		/** Whether the outline is a drawer here, so that the top bar has the button for it. */
		drawer: boolean;
		onmode: (mode: ViewMode) => void;
		/** Whether a newer build is deployed (ADR-0012); the phone's status button shows it. */
		updates?: AppUpdates | undefined;
	}
	let { app, theme, layout, mode, drawer, onmode, updates }: Props = $props();

	const phone = $derived(layout === 'phone');
	/** On a desktop the dropdown is toggled by the button's `popovertarget` once it is loaded (as SyncStatus). */
	function openProject(): void {
		if (layout !== 'desktop' || !app.inspector.projectReady) app.inspector.projectOpen = true;
	}
	/** The finish day; the time of day is in the status card. Null before the first good schedule. */
	const finish = $derived(
		app.status?.finish && app.run?.finish
			? formatFinish(app.run.finish, undefined, { dateStyle: 'medium' })
			: null,
	);
</script>

<header class="topbar" data-layout={layout}>
	{#if phone}
		<h1 class="sr-only">{strings.appName}</h1>
		<div class="title"><PlanChip {app} title sheet /><HealthButton {app} layout="phone" /></div>
		<p class="finish" class:outdated={app.status?.outdated} data-testid="topbar-finish">
			{#if finish !== null}
				<span class="key">{strings.status.finish}</span>
				<time datetime={app.run?.finish?.date}>{finish}</time>
			{:else}
				<span class="key">{app.status?.label ?? strings.status.engineStarting}</span>
			{/if}
		</p>
		<SyncStatus {app} sheet />
		<button
			type="button"
			class="project-button"
			aria-haspopup="dialog"
			title={strings.inspector.openProject}
			onclick={() => (app.inspector.projectOpen = true)}
		>
			<Icon name="sliders" size={17} />
			<span class="sr-only">{strings.inspector.projectSettings}</span>
		</button>
		<UndoRedo {app} phone />
		<StatusButton {app} {updates} {theme} />
		<LazyMount
			when={app.historyOpen}
			load={() => import('./HistorySheet.svelte')}
			props={{ app }}
		/>
	{:else}
		{#if drawer}
			<button
				type="button"
				class="outline-button"
				aria-haspopup="dialog"
				aria-expanded={app.outlineOpen}
				title={strings.panels.outlineOpen}
				onclick={() => (app.outlineOpen = true)}
			>
				<Icon name="panel" size={17} />
				<span class="sr-only">{strings.panels.outlineOpen}</span>
			</button>
		{/if}
		<h1 class="brand">
			<Mark size={26} />
			<span class="wordmark">{strings.appName}</span>
		</h1>
		<span class="rule" aria-hidden="true"></span>
		<div class="plan"><PlanChip {app} sheet={layout === 'tablet'} /></div>
		<SyncStatus {app} sheet={layout === 'tablet'} />
		<UndoRedo {app} />
		<div class="centre"><ModeSwitch {mode} {onmode} /></div>
		<button
			type="button"
			class="project-button"
			aria-haspopup="dialog"
			aria-expanded={app.inspector.projectOpen}
			popovertarget={layout === 'desktop' ? PROJECT_POPOVER : undefined}
			title={strings.inspector.openProject}
			onclick={openProject}
		>
			<Icon name="sliders" size={17} />
			<span class="sr-only">{strings.inspector.projectSettings}</span>
		</button>
		<HealthButton {app} layout={layout === 'desktop' ? 'desktop' : 'tablet'} />
		<EngineStatus state={app.engine} adaptive />
		<ThemeToggle {theme} />
	{/if}
</header>

<style>
	.topbar {
		container: topbar / inline-size;
		display: flex;
		align-items: center;
		gap: 12px;
		min-block-size: var(--size-topbar);
		padding: 0 20px;
	}
	/* Two rows: the plan's name, then the controls. --size-topbar (tokens.css) is their height. */
	.topbar[data-layout='phone'] {
		flex-wrap: wrap;
		align-content: center;
		gap: 2px 6px;
		padding: env(safe-area-inset-top) 10px 4px;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 0;
		font-weight: 400;
	}
	.wordmark {
		font-family: var(--font-display);
		font-size: 26px;
		letter-spacing: -0.01em;
		line-height: 1;
	}
	.rule {
		inline-size: 1px;
		block-size: 24px;
		margin-inline: 4px;
		background: var(--color-border-strong);
	}
	.plan {
		min-inline-size: 0;
		flex: 0 1 16rem;
	}
	/* The mode switch keeps its width: what is short of room is the plan chip, which ellipsises. */
	.centre {
		display: flex;
		justify-content: center;
		flex: 1 0 auto;
	}
	.title {
		display: flex;
		gap: var(--space-2);
		flex: 1 0 100%;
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
	.outline-button,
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
	.outline-button:hover,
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
	@container topbar (max-width: 899px) {
		.wordmark {
			display: none;
		}
		.rule {
			display: none;
		}
		.plan {
			flex-basis: 11rem;
		}
	}
</style>
