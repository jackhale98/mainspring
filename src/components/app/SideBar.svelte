<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The bar on the left of a desktop and a tablet (ADR-0025 #1): the mark, the five views with an
	icon above the name, and at its foot what is about the whole plan: the outline (where it is a
	drawer), Health with its count, the theme and Settings. It replaced the view switcher in each
	view's row of tools, where four of the five were icons without a name.

	The views are a radio group with one tab stop (Up, Down, Left, Right, Home and End move and
	choose), as the switcher was. In Text none is chosen, for no view is on screen; a press brings the
	view up beside the text. A button's tooltip names its shortcut (lib/state/keys.ts).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { IconName } from '../../lib/icons';
	import type { AppState } from '../../lib/state/app.svelte';
	import { appKeys } from '../../lib/state/app-keys.svelte';
	import type { View } from '../../lib/state/selection.svelte';
	import { nextPref, type ThemePref } from '../../lib/state/theme';
	import type { ThemeState } from '../../lib/state/theme.svelte';
	import { strings } from '../../lib/strings';
	import { VIEWS } from '../../lib/workload/prefs';
	import Icon from '../Icon.svelte';
	import Mark from './Mark.svelte';

	interface Props {
		app: AppState;
		theme: ThemeState;
		/** A desktop: Health and Settings open beside the view; on a tablet they are sheets. */
		desktop: boolean;
		/** The view on screen; null in Text. */
		view: View | null;
		onview: (view: View) => void;
		/** Whether the outline is a drawer here, so that the bar has the button for it. */
		drawer: boolean;
	}
	let { app, theme, desktop, view, onview, drawer }: Props = $props();

	const S = strings.people;
	const ICON: Record<View, IconName> = {
		gantt: 'visual',
		work: 'work',
		workload: 'grid',
		resources: 'users',
		calendar: 'calendar',
		reports: 'file',
		costs: 'costs',
	};
	/** Costs is in the bar only while the plan has them (ADR-0030), or while it is what shows. */
	const views = $derived(
		app.run?.lastGood?.result.costs || view === 'costs' ? VIEWS : VIEWS.slice(0, -1),
	);
	const THEME: Record<ThemePref, IconName> = { system: 'system', light: 'sun', dark: 'moon' };
	const P = strings.theme.pref;
	const themeName = $derived(strings.theme.button(P[theme.pref], P[nextPref(theme.pref)]));

	const count = $derived(app.health.count);
	/** "999+" keeps the badge from growing past the bar on a plan with hundreds of findings. */
	const badge = $derived(count === null ? '' : count > 999 ? '999+' : String(count));

	let list: HTMLElement | undefined = $state();
	async function onkeydown(e: KeyboardEvent): Promise<void> {
		const at = view === null ? -1 : views.indexOf(view);
		const last = views.length - 1;
		const to =
			e.key === 'ArrowDown' || e.key === 'ArrowRight'
				? (at + 1) % views.length
				: e.key === 'ArrowUp' || e.key === 'ArrowLeft'
					? at <= 0
						? last
						: at - 1
					: e.key === 'Home'
						? 0
						: e.key === 'End'
							? last
							: -1;
		const next = views[to];
		if (next === undefined) return;
		e.preventDefault();
		onview(next);
		await tick();
		list?.querySelector<HTMLElement>(`[data-choice="${next}"]`)?.focus();
	}
</script>

<nav class="bar" aria-label={strings.panels.bar} data-testid="side-bar">
	<h1 class="brand" title={strings.appName}>
		<Mark size={28} /><span class="sr-only">{strings.appName}</span>
	</h1>
	<!-- The group's keys are its own; its buttons are the interactive elements. -->
	<!-- svelte-ignore a11y_interactive_supports_focus -->
	<div
		class="views"
		role="radiogroup"
		aria-label={S.switcher}
		data-view-switcher
		bind:this={list}
		{onkeydown}
	>
		{#each views as id, i (id)}
			<button
				type="button"
				role="radio"
				class="item"
				data-choice={id}
				aria-checked={view === id}
				tabindex={view === id || (view === null && i === 0) ? 0 : -1}
				title="{S.view[id]}{id === 'costs' ? '' : appKeys.hint(id)}"
				onclick={() => onview(id)}
			>
				<Icon name={ICON[id]} size={19} /><span class="label">{S.view[id]}</span>
			</button>
		{/each}
	</div>
	<div class="foot">
		{#if drawer}
			<button
				type="button"
				class="item"
				aria-haspopup="dialog"
				aria-expanded={app.outlineOpen}
				onclick={() => (app.outlineOpen = true)}
			>
				<Icon name="list" size={19} /><span class="label">{strings.panels.outlineOpen}</span>
			</button>
		{/if}
		<button
			type="button"
			class="item"
			class:open={app.health.open}
			aria-label={strings.health.button(count)}
			aria-expanded={app.health.open}
			aria-controls={desktop ? 'inspector-panel' : undefined}
			aria-haspopup={desktop ? undefined : 'dialog'}
			title="{strings.health.button(count)}{appKeys.hint('health')}"
			data-testid="health-button"
			data-count={count ?? ''}
			onclick={() => app.health.toggle()}
		>
			<Icon name="pulse" size={19} /><span class="label">{strings.health.tab}</span>
			{#if count !== null}
				<span class="count" class:zero={count === 0} aria-hidden="true" data-testid="health-count"
					>{badge}</span
				>
			{/if}
		</button>
		<button
			type="button"
			class="item"
			data-testid="theme-toggle"
			data-pref={theme.pref}
			aria-label={themeName}
			title={themeName}
			onclick={() => theme.cycle()}
		>
			<Icon name={THEME[theme.pref]} size={19} /><span class="label">{strings.theme.label}</span>
		</button>
		<button
			type="button"
			class="item"
			class:open={app.inspector.projectOpen}
			data-testid="settings-button"
			data-app-key="settings"
			aria-haspopup={desktop ? undefined : 'dialog'}
			aria-expanded={app.inspector.projectOpen}
			aria-controls={desktop ? 'inspector-panel' : undefined}
			title="{strings.panels.settings}{appKeys.hint('settings')}"
			onclick={() => (app.inspector.projectOpen = !app.inspector.projectOpen)}
		>
			<Icon name="sliders" size={19} /><span class="label">{strings.panels.settings}</span>
		</button>
	</div>
</nav>

<style>
	.bar {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: var(--space-2);
		min-block-size: 0;
		padding-block: 0 var(--gap-panel);
		overflow: hidden auto;
		scrollbar-width: none;
	}
	.brand {
		display: grid;
		flex: none;
		place-items: center;
		block-size: var(--size-topbar);
		margin: 0;
		font-size: 0;
	}
	.views,
	.foot {
		display: flex;
		flex: none;
		flex-direction: column;
		gap: 2px;
	}
	.foot {
		margin-block-start: auto;
	}
	.item {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 5px;
		min-block-size: 54px;
		padding: 6px 2px;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-text-muted);
		font: inherit;
		font-size: 12px;
		font-weight: 500;
		line-height: 1.2;
		cursor: pointer;
		transition:
			background-color var(--motion-fast),
			color var(--motion-fast);
	}
	.item:hover {
		background: var(--color-row-hover);
		color: var(--color-text);
	}
	.item[aria-checked='true'],
	.item.open {
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
		color: var(--color-text);
	}
	.item[aria-checked='true'] {
		font-weight: 600;
	}
	.item[aria-checked='true'] :global(.icon) {
		color: var(--color-brass-ink);
	}
	/* Inside the item: the bar scrolls on a low window, which would cut a ring outside it. */
	.item:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
	}
	.count {
		position: absolute;
		inset-block-start: 2px;
		inset-inline-start: calc(50% + 5px);
		min-inline-size: 18px;
		padding: 2px 5px;
		border-radius: var(--radius-pill);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-size: 11px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		line-height: 1.25;
		text-align: center;
	}
	.count.zero {
		background: var(--color-badge-bg);
		color: var(--color-badge-text);
	}
	/* A low window: the names stay, the air goes. */
	@media (max-height: 680px) {
		.item {
			gap: 3px;
			min-block-size: 44px;
			padding-block: 3px;
		}
	}
</style>
