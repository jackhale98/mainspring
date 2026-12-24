<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Settings, in the side panel of a desktop and the sheet of a tablet (ADR-0025 #5): "This plan", which
	is written to the project header (ProjectEditor.svelte) or kept for the plan on this device (the plan
	checks, which plan health has too), and "In this browser". Each row shows its value and opens in
	place; the open ones are remembered with the details' sections (lib/inspector/sections.ts).
	A phone has a sheet for each part (ProjectSheet.svelte, storage/SettingsSheet.svelte).
-->
<script lang="ts">
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import { defaultHealthSettings } from '../../lib/health/settings';
	import { CHECK_IDS } from '../../lib/health/types';
	import type { ProjectRow } from '../../lib/inspector/project-rows';
	import type { Section } from '../../lib/inspector/sections';
	import { detailSections } from '../../lib/inspector/sections.svelte';
	import { appKeys } from '../../lib/state/app-keys.svelte';
	import type { ThemePref } from '../../lib/state/theme';
	import type { ThemeState } from '../../lib/state/theme.svelte';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
	import { strings } from '../../lib/strings';
	import { keysStrings as K } from '../../lib/strings-keys';
	import { settingsStrings as S } from '../../lib/strings-settings';
	import { scenariosStrings as X } from '../../lib/strings-scenarios';
	import ManageList from '../scenarios/ManageList.svelte';
	import LazyMount from '../app/LazyMount.svelte';
	import { loadSetting } from '../costs/load.svelte';
	import EngineDetails from '../app/EngineDetails.svelte';
	import LetterKeys from '../app/LetterKeys.svelte';
	import HealthSettingsForm from '../health/HealthSettingsForm.svelte';
	import { BrowserSettings } from '../storage/browser-settings.svelte';
	import BrowserPart from '../storage/BrowserPart.svelte';
	import { getInspector } from './context';
	import DetailRow from './DetailRow.svelte';
	import { ProjectFrame } from './project-frame.svelte';
	import ProjectEditor from './ProjectEditor.svelte';
	import ProjectOff from './ProjectOff.svelte';

	let { theme, updates }: { theme: ThemeState; updates?: AppUpdates | undefined } = $props();
	const { app, showInText } = getInspector();
	const uid = $props.id();
	const frame = new ProjectFrame(app);
	// svelte-ignore state_referenced_locally
	const browser = new BrowserSettings(app, updates);
	let root: HTMLElement | undefined = $state();

	// It is mounted anew each time it opens: what the browser says is read then, and the focus moves in.
	onMount(() => {
		frame.load();
		browser.load();
		app.health.ensureSettings();
		root?.querySelector<HTMLElement>('summary')?.focus();
		return () => browser.dispose();
	});

	// Asked for one setting (the install hint): its row is opened, and has the focus.
	$effect(() => {
		const id = app.inspector.settingsRow;
		if (id === null) return;
		untrack(() => {
			app.inspector.settingsRow = null;
			detailSections.set(id, true);
		});
		void tick().then(() => {
			const line = root?.querySelector(`[data-detail="${id.slice('set-'.length)}"]`);
			line?.scrollIntoView({ block: 'nearest' });
			line?.querySelector('summary')?.focus();
		});
	});

	const rows = $derived(
		new Map([...(frame.rows?.main ?? []), ...(frame.rows?.other ?? [])].map((r) => [r.key, r])),
	);
	/** A row of several settings: those the plan sets, or the first one's default. */
	const value = (...keys: ProjectRow[]): string => {
		const facts = keys.flatMap((k) => rows.get(k) ?? []);
		const set = facts.filter((f) => !f.unset);
		return (set.length > 0 ? set : facts.slice(0, 1)).map((f) => f.value).join(', ');
	};
	const checks = $derived.by(() => {
		const { enabled } = app.health.settings ?? defaultHealthSettings();
		const on = CHECK_IDS.filter((c) => enabled[c]).length;
		return on === CHECK_IDS.length ? S.short.checksOn : S.short.checksSome(on, CHECK_IDS.length);
	});
	const engine = $derived(app.status?.engine ?? null);
	const THEMES: readonly ThemePref[] = ['system', 'light', 'dark'];

	type Row = keyof typeof S.row;
</script>

{#snippet row(name: Row, text: string, body: Snippet, fields = false)}
	{@const id = `set-${name}` as Section}
	<DetailRow
		setting
		{fields}
		{name}
		label={S.row[name]}
		value={text}
		open={detailSections.isOpen(id)}
		onopen={(on) => detailSections.set(id, on)}
	>
		{@render body()}
	</DetailRow>
{/snippet}

<div class="settings" bind:this={root} data-testid="settings-panel">
	<section aria-labelledby="{uid}-plan">
		<h3 id="{uid}-plan">{S.plan}</h3>
		<ProjectOff {frame} />
		{#if frame.details}
			{#snippet dates()}
				<div class="fields">
					<ProjectEditor key="name" {frame} />
					<ProjectEditor key="dates" {frame} />
				</div>
			{/snippet}
			{#snippet now()}<ProjectEditor key="now" {frame} />{/snippet}
			{#snippet hours()}
				<div class="fields">
					<ProjectEditor key="hours" {frame} />
					<ProjectEditor key="daily" {frame} />
					<ProjectEditor key="week" {frame} />
				</div>
			{/snippet}
			{#snippet timezone()}<ProjectEditor key="timezone" {frame} />{/snippet}
			{#snippet format()}
				<div class="fields">
					<ProjectEditor key="timeformat" {frame} />
					<ProjectEditor key="currency" {frame} />
				</div>
			{/snippet}
			{@render row('dates', value('dates'), dates, true)}
			{@render row('now', value('now'), now)}
			{#snippet baseline()}<ManageList {app} kind="baseline" />{/snippet}
			{@render row('baseline', X.count(app.scenarios.baselines.length), baseline)}
			{#snippet scenarios()}<ManageList {app} kind="scenario" />{/snippet}
			{@render row('scenarios', X.count(app.index?.scenarios.length ?? 0), scenarios)}
			<LazyMount
				load={loadSetting}
				when
				props={{
					app,
					place: 'panel',
					open: detailSections.isOpen('set-costs'),
					onopen: (on: boolean) => detailSections.set('set-costs', on),
					onshow: showInText,
				}}
			/>
			{@render row('hours', value('hours', 'daily'), hours, true)}
			{@render row('timezone', value('timezone'), timezone)}
			{@render row('format', value('timeformat', 'currency'), format, true)}
		{/if}
		{#snippet checksBody()}<HealthSettingsForm {app} />{/snippet}
		{@render row('checks', checks, checksBody)}
	</section>

	<section aria-labelledby="{uid}-browser">
		<h3 id="{uid}-browser">{S.browser}</h3>
		{#snippet themes()}
			<fieldset class="themes">
				<legend>{S.row.theme}</legend>
				{#each THEMES as pref (pref)}
					<label>
						<input
							type="radio"
							name="{uid}-theme"
							value={pref}
							checked={theme.pref === pref}
							onchange={() => theme.set(pref)}
						/>
						{strings.theme.pref[pref]}
					</label>
				{/each}
			</fieldset>
		{/snippet}
		{#snippet editor()}<BrowserPart part="editor" {browser} />{/snippet}
		{#snippet move()}<ProjectEditor key="move" {frame} />{/snippet}
		{#snippet github()}<BrowserPart part="github" {browser} />{/snippet}
		{#snippet keys()}
			<div class="keys">
				<LetterKeys />
				<button
					type="button"
					data-testid="settings-shortcuts"
					onclick={() => (appKeys.listOpen = true)}>{K.all}</button
				>
			</div>
		{/snippet}
		{@render row('theme', strings.theme.pref[theme.pref], themes)}
		{@render row('editor', browser.value('editor'), editor)}
		{@render row('move', value('move'), move)}
		{@render row('github', browser.value('github'), github)}
		{@render row('keys', appKeys.on ? S.short.letters : S.short.noLetters, keys)}
		{#each browser.parts.filter((p) => p !== 'editor' && p !== 'github') as part (part)}
			{#snippet body()}<BrowserPart {part} {browser} />{/snippet}
			{@render row(part, browser.value(part), body)}
		{/each}
		{#snippet about()}<EngineDetails info={engine} />{/snippet}
		{#if engine}
			{@render row('engine', engine.versions[0]?.value ?? '', about)}
		{/if}
	</section>
</div>

<style>
	.settings {
		display: grid;
		gap: var(--space-4);
	}
	h3 {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.fields,
	.keys {
		display: grid;
		gap: var(--space-3);
	}
	.keys {
		justify-items: start;
		font-size: var(--text-sm);
	}
	.keys button {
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
	.keys button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.themes {
		display: flex;
		flex-wrap: wrap;
		column-gap: var(--space-6);
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	input {
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	label:has(input:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-md);
	}
	@media (pointer: coarse) {
		label,
		.keys button {
			min-block-size: var(--size-tap);
		}
	}
</style>
