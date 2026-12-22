<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The plan's status in the top bar, on every layout. On a phone (`phone`; polish 8) it is one 44 px
	button whose icon is the plan's combined state (StatusGlyph), with a small brass pip when a newer
	build is deployed (ADR-0012). On a desktop and a tablet (ADR-0025 #2, in place of the footer) it
	says the finish date beside the icon, and what has to be seen or pressed without opening
	anything stands before it: the problem counts, which go to the next problem, Try again after a
	failure, and Reload for a new version. Its name says the state, the problem counts and the update,
	and what it opens.
	Pressing it opens a card with, in order: the plan's status (state, finish with its change,
	the problem counts as a button that goes to the next problem, messages without a place, and on
	a failure the reason with Try again); on a phone the "Plan health: N" row, which opens the full-height
	Health sheet (phase-3.md 9.1), the History and the Appearance; a prominent New version button when
	one is out; and the engine's details (EngineDetails). The StatusStrip's hidden
	"Plan status" group still speaks the runs; this is the visible half and holds the controls.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { statusGlyph } from '../../lib/state/status';
	import { THEME_PREFS } from '../../lib/state/theme';
	import type { ThemeState } from '../../lib/state/theme.svelte';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
	import { formatFinish, type Finish } from '../../lib/schedule/finish';
	import { engineLine, historyStrings, strings } from '../../lib/strings';
	import Popover from '../ui/Popover.svelte';
	import EngineDetails from './EngineDetails.svelte';
	import StatusGlyph from './StatusGlyph.svelte';

	interface Props {
		app: AppState;
		updates?: AppUpdates | undefined;
		/** Where the phone's theme choice lives (the top bar has no room for a toggle). */
		theme?: ThemeState | undefined;
		/** The phone's form: the icon alone, and a card with the phone's own rows. */
		phone?: boolean;
	}
	let { app, updates, theme, phone = false }: Props = $props();

	const id = $props.id();
	const s = $derived(app.status);
	const glyph = $derived(statusGlyph(s, app.engine));
	const problems = $derived(s ? s.errors + s.warnings : 0);
	const available = $derived(updates?.status === 'available');
	const year = (f: Finish): string => formatFinish(f, 'en', { year: 'numeric' });
	/** The finish day beside the icon (after a failure its words stand there), without the year when it is the plan's day's own. */
	const finish = $derived.by(() => {
		const at = app.run?.finish;
		if (phone || !s?.finish || s.failure || !at) return null;
		const now = app.run?.lastGood?.result.project?.now;
		return formatFinish(at, undefined, {
			month: 'short',
			day: 'numeric',
			...(now !== undefined && year(at) === year({ ...at, date: now }) ? {} : { year: 'numeric' }),
		});
	});

	/** The words beside the icon; the button's name begins with them (WCAG 2.5.3). */
	const lead = $derived(s?.outdated ? strings.status.lastFinish : strings.status.finishes);
	const name = $derived(
		(finish === null ? '' : `${lead} ${finish}. `) +
			strings.status.button.name(
				s?.label ?? strings.engine.status[app.engine],
				s && problems > 0 ? s.counts : null,
				available,
			),
	);

	let popover: HTMLElement | undefined = $state();
	let unlocated: HTMLDetailsElement | undefined = $state();

	function reload(): void {
		// What autosave holds is stored first (T4 review L1); then it asks only if changes would be
		// lost, a save runs or the conflict view is open (ADR-0012 amendment).
		void app.flush().then(() => updates?.reloadAsking(app.reloadQuestion));
	}

	/** The History sheet: the way in for anyone who cannot press and hold Undo. */
	function openHistory(): void {
		popover?.hidePopover();
		app.historyOpen = true;
	}

	/** Plan health (phase-3.md 9.1): closes this card and opens the full-height Health sheet. */
	function openHealth(): void {
		popover?.hidePopover();
		app.health.show();
	}

	/** Goes to the next problem (the Text tab on a phone) and closes this card. */
	function jump(): void {
		if (app.goToNextProblem()) {
			popover?.hidePopover();
			return;
		}
		// Nothing to jump to: the messages without a place are the only ones left.
		if (!popover?.matches(':popover-open')) popover?.showPopover();
		if (unlocated) unlocated.open = true;
	}
</script>

{#if !phone}
	<div class="now">
		{#if problems > 0}
			<button
				type="button"
				class="counts"
				onclick={jump}
				title={strings.status.nextProblem}
				data-testid="problem-counts">{s?.counts}</button
			>
		{/if}
		{#if s?.failure}
			<button type="button" class="counts strong" onclick={() => app.retry()}>
				{strings.engine.retry}
			</button>
		{/if}
		{#if available}
			<button
				type="button"
				class="counts update"
				aria-label={strings.update.reloadLabel}
				title={strings.update.reloadLabel}
				onclick={reload}
				data-testid="update-reload"
			>
				<span class="pip" aria-hidden="true"></span>
				<span aria-hidden="true"
					><span class="long">{strings.update.available} · </span>{strings.update.reload}</span
				>
			</button>
		{/if}
	</div>
{/if}
<button
	type="button"
	class="status-button"
	class:wide={!phone}
	class:outdated={s?.outdated}
	popovertarget="status-details-{id}"
	aria-label={name}
	title={strings.status.button.title}
	data-testid="status-button"
	data-glyph={glyph}
>
	<StatusGlyph kind={glyph} size={phone ? 22 : 18} />
	{#if !phone}
		<span class="words" aria-hidden="true">
			{#if finish !== null && s}
				<span class="key">{lead}</span>
				<time datetime={app.run?.finish?.date}>{finish}</time>
			{:else}
				{s?.label ?? strings.status.engineStarting}
			{/if}
		</span>
	{/if}
	{#if available && phone}<span class="pip" aria-hidden="true" data-testid="update-pip"></span>{/if}
	<!-- The engine's own line, for tests and tools that wait on it; the name above already speaks. -->
	<span class="sr-only" aria-hidden="true" data-testid="engine-status" data-state={app.engine}>
		{engineLine(app.engine)}
	</span>
</button>
<Popover
	id="status-details-{id}"
	title={strings.status.button.popoverTitle}
	testid="engine-info-details"
	placement={phone ? 'center' : 'anchor'}
	align="end"
	bind:popover
>
	<div class="phone-details" class:compact={!phone}>
		{#if s}
			<p class="state" data-kind={s.kind}>
				<StatusGlyph kind={glyph} size={16} />{s.label}
			</p>
			<p class="finish" class:outdated={s.outdated}>
				<span class="key">{strings.status.finish}</span>
				{#if s.finish}
					<time datetime={app.run?.finish?.date}>{s.finish}</time>
					{#if s.zone && !phone}<span class="muted">{s.zone}</span>{/if}
					{#if s.delta}<span class="muted">{s.delta}</span>{/if}
					{#if s.outdated}<span class="badge">{strings.status.lastGood}</span>{/if}
				{:else}
					<span class="muted">{strings.status.noFinish}</span>
				{/if}
			</p>
			{#if s.failure}
				<p class="failure">{s.failure}</p>
				<button type="button" class="primary" onclick={() => app.retry()}>
					{strings.engine.retry}
				</button>
			{/if}
			{#if problems > 0}
				<button type="button" class="row" onclick={jump} data-testid="next-problem">
					<span>{s.counts}</span><span class="hint">{strings.status.nextProblem}</span>
				</button>
			{:else if !s.failure}
				<p class="muted">{s.counts}</p>
			{/if}
			{#if s.unlocated.length > 0}
				<!-- Open where the card has the room: one press from the bar, as in the footer before. -->
				<details class="unlocated" open={!phone} bind:this={unlocated}>
					<summary>{strings.status.unlocated(s.unlocated.length)}</summary>
					<ul>
						{#each s.unlocated as d, i (i)}
							<li>
								<strong>{strings.status.severity[d.severity]}.</strong>
								{d.message}{d.hint ? ` ${d.hint}` : ''}
							</li>
						{/each}
					</ul>
				</details>
			{/if}
		{:else}
			<p class="state"><StatusGlyph kind={glyph} size={16} />{strings.engine.status[app.engine]}</p>
		{/if}
		{#if available && phone}
			<button type="button" class="primary update" onclick={reload} data-testid="update-reload">
				<span class="pip" aria-hidden="true"></span>
				{`${strings.update.available} · ${strings.update.reload}`}
			</button>
		{/if}
		{#if phone}
			<button type="button" class="row" onclick={openHealth} data-testid="open-health">
				<span>{strings.health.cardRow(app.health.count)}</span>
			</button>
			<button
				type="button"
				class="row"
				disabled={!app.history.canUndo}
				onclick={openHistory}
				data-testid="open-history"
			>
				<span>{historyStrings.sheet.open}</span>
			</button>
		{/if}
		{#if theme}
			<fieldset class="appearance" data-testid="appearance">
				<legend>{strings.theme.appearance}</legend>
				<div class="choices">
					{#each THEME_PREFS as pref (pref)}
						<label class:on={theme.pref === pref}>
							<input
								type="radio"
								name="appearance-{id}"
								value={pref}
								checked={theme.pref === pref}
								onchange={() => theme.set(pref)}
							/>
							<span>{strings.theme.pref[pref]}</span>
						</label>
					{/each}
				</div>
			</fieldset>
		{/if}
	</div>
	<EngineDetails info={s?.engine ?? null} {updates} onreload={reload} {app} />
</Popover>

<style>
	.status-button {
		position: relative;
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		inline-size: var(--size-tap);
		block-size: var(--size-tap);
		padding: 0;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
		color: var(--color-text);
		cursor: pointer;
	}
	.status-button:hover {
		background: var(--color-row-hover);
	}
	/* A desktop and a tablet: the finish date beside the icon, at the end of the bar's free space. */
	.now {
		display: flex;
		flex: 1 1 0;
		justify-content: flex-end;
		gap: 6px;
	}
	.counts {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: none;
		block-size: var(--size-control);
		padding-inline: 12px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	.counts:hover {
		background: var(--color-row-hover);
	}
	.counts.strong {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.counts.strong:hover {
		background: var(--color-accent-hover);
	}
	.counts.update {
		border-color: var(--color-mark-brass);
	}
	.status-button.wide {
		gap: 6px;
		inline-size: auto;
		block-size: var(--size-control);
		padding-inline: 8px 12px;
		border-color: transparent;
		background: transparent;
		box-shadow: none;
		font: inherit;
		font-size: var(--text-sm);
		white-space: nowrap;
	}
	.status-button.wide:hover {
		background: var(--color-row-hover);
	}
	.status-button:focus-visible,
	.counts:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	.words .key {
		font-size: inherit;
	}
	.words time {
		font-family: inherit;
		font-size: inherit;
		font-weight: 600;
	}
	.outdated .words time {
		color: var(--color-text-muted);
		font-style: italic;
	}
	/* A narrow bar: the date alone, and the short form of a new version. */
	@container topbar (max-width: 899px) {
		.words .key,
		.counts .long {
			display: none;
		}
	}
	.pip {
		flex: none;
		inline-size: 8px;
		block-size: 8px;
		border-radius: 50%;
		background: var(--color-mark-brass);
	}
	.status-button .pip {
		position: absolute;
		inset-block-start: 5px;
		inset-inline-end: 5px;
		box-shadow: 0 0 0 2px var(--color-surface);
	}
	.phone-details {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: var(--space-2);
		/* Every button in this card is 44 px tall (the engine details below use it too). */
		--details-tap: var(--size-tap);
	}
	.phone-details.compact {
		--details-tap: var(--size-control);
	}
	.phone-details p {
		margin: 0;
	}
	.state {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-weight: 600;
	}
	.finish {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-1) var(--space-2);
	}
	.finish.outdated {
		color: var(--color-text-muted);
		font-style: italic;
	}
	.key,
	.muted {
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	time {
		font-family: var(--font-display);
		font-size: 1.15em;
	}
	.badge {
		padding: 0 var(--space-2);
		border-radius: var(--radius-pill);
		background: var(--color-badge-bg);
		color: var(--color-badge-text);
		font-size: var(--text-xs);
		font-style: normal;
	}
	.failure {
		color: var(--color-diagnostic-error);
		font-weight: 600;
	}
	.phone-details button {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		min-block-size: var(--details-tap);
		padding: var(--space-1) var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.phone-details button:hover {
		background: var(--color-row-hover);
	}
	.phone-details button.row {
		justify-content: space-between;
		font-weight: 600;
	}
	.hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 400;
	}
	.phone-details button.primary {
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.phone-details button.primary:hover {
		background: var(--color-accent-hover);
	}
	/* A new build is out: brass, the update's colour everywhere else (ADR-0012). */
	.phone-details button.update {
		border-color: var(--color-mark-brass);
		background: var(--color-surface);
		color: var(--color-text);
	}
	.phone-details button.update:hover {
		background: var(--color-row-hover);
	}
	.phone-details button:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}
	.appearance {
		margin: 0;
		padding: 0;
		border: 0;
		min-inline-size: 0;
	}
	.appearance legend {
		padding: 0;
		margin-block-end: var(--space-1);
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	/* Three choices as one segmented control; the radios are real, so the arrow keys work. */
	.choices {
		display: flex;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		overflow: hidden;
	}
	.choices label {
		position: relative;
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		min-block-size: var(--size-tap);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.choices label + label {
		border-inline-start: 1px solid var(--color-border-strong);
	}
	.choices label.on {
		background: var(--color-accent);
		color: var(--color-accent-text);
		font-weight: 600;
	}
	.choices input {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.choices label:has(input:focus-visible) {
		outline: 3px solid var(--color-focus);
		outline-offset: -3px;
	}
	.unlocated summary {
		display: flex;
		align-items: center;
		min-block-size: var(--size-tap);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.unlocated ul {
		margin: var(--space-2) 0 0;
		padding-inline-start: var(--space-4);
		font-size: var(--text-sm);
	}
	.unlocated li + li {
		margin-block-start: var(--space-2);
	}
</style>
