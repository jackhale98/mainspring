<!-- SPDX-License-Identifier: GPL-2.0-or-later
	Over 400 lines: the settings are one snippet drawn in two layouts, with the edits each one sends beside it.
-->
<!--
	The project settings (phase-2.md 9.3 "Project sheet"; phase-4.md 47): the plan's name, the frame's
	start and end, the status date and the time zone, written to the project header through the edit
	API, and (phase-3.md 9.6, phase-2.md 19.9) the rest of the frame: the working hours per weekday
	(the editor shared with a person's details), the hours in a working day, the first day of the week
	(the load columns follow it), the time format and the currency.

	One snippet per setting, in two layouts. A desktop has a dropdown under the button, with every field
	open and its name beside it, the week next to them. A tablet or a phone has a bottom sheet of short
	rows that open in place (ShortRows.svelte, lib/inspector/project-rows.ts), as a task's details.

	It also holds the move preference (ADR-0008, amended 2026-11-13): the answer to "how should moving
	a task change the plan?" is asked once per browser, and this is where it is shown, changed or
	cleared. Clearing it ("Ask me next time") makes the next move ask again. The preference is a
	browser setting, not part of the plan: it is never written to the text.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import type { MoveKind } from '../../lib/gantt/intents';
	import { projectEdit, type ProjectField } from '../../lib/inspector/edit';
	import { projectDetails } from '../../lib/inspector/project';
	import { projectRows, type ProjectRow } from '../../lib/inspector/project-rows';
	import { PROJECT_POPOVER } from '../../lib/state/inspector.svelte';
	import { weekOf } from '../../lib/resources/hours';
	import { readBeforeOf, sameFileBefore } from '../../lib/resources/sites';
	import {
		dailyHoursEdit,
		dailyHoursStep,
		textSettingEdit,
		weekStartEdit,
	} from '../../lib/resources/project-edit';
	import { inspectorStrings as S } from '../../lib/strings';
	import { projectSheetStrings as P } from '../../lib/strings-project-sheet';
	import { projectFrameStrings as F } from '../../lib/strings-resources';
	import Sheet from '../Sheet.svelte';
	import Popover from '../ui/Popover.svelte';
	import CommitInput from './CommitInput.svelte';
	import { getInspector } from './context';
	import DateInput from './DateInput.svelte';
	import Field from './Field.svelte';
	import ShortRows from './ShortRows.svelte';
	import Stepper from './Stepper.svelte';
	import WorkingHoursEditor from './WorkingHoursEditor.svelte';

	interface Props {
		/** A bottom sheet: the layout is a tablet or a phone, not a desktop. */
		sheet: boolean;
	}
	let { sheet }: Props = $props();
	const { app, actions, showInText } = getInspector();
	const uid = $props.id();

	const open = $derived(app.inspector.projectOpen);
	const details = $derived(
		app.index ? projectDetails(app.index, app.workspace, app.run?.indexVersion) : null,
	);

	/** The zone names the browser knows, for the field's suggestions. */
	const zones: readonly string[] = (() => {
		try {
			return Intl.supportedValuesOf('timeZone');
		} catch {
			return [];
		}
	})();

	const commit = (field: ProjectField) => async (text: string) => {
		const e = projectEdit(field, text);
		return e ? (await actions.edit(e)).status === 'applied' : false;
	};
	const text = (f: NonNullable<typeof details>['now']): string =>
		f.kind === 'own' || f.kind === 'inherited' ? f.text : '';
	const ok = async (p: Promise<{ status: string }>): Promise<boolean> =>
		(await p).status === 'applied';

	// The rest of the frame (module comment). A project header written with a macro is text only.
	const frameOff = $derived(app.index?.project?.textOnly ?? null);
	const week = $derived(
		app.index
			? weekOf(
					app.index,
					{ kind: 'project' },
					app.workspace ? readBeforeOf(app.workspace.snapshot().includes) : sameFileBefore,
				)
			: null,
	);
	const dailyKey = 'project:dailyworkinghours';
	let lastDaily: Promise<{ status: string }> = Promise.resolve({ status: 'cancelled' });
	const daily = {
		press: (total: number, base: number): void => {
			lastDaily = actions.edit(dailyHoursStep(base + total), dailyKey);
		},
		end: async (): Promise<boolean> => {
			actions.flush(dailyKey);
			return (await lastDaily).status === 'applied';
		},
		type: async (typed: string): Promise<boolean> => {
			const e = dailyHoursEdit(typed);
			return e === null ? false : ok(actions.edit(e));
		},
	};
	const dailyValue = $derived.by(() => {
		const f = details?.dailyHours;
		if (!f || f.kind === 'text-only') return f ? null : 8;
		const n = Number(text(f));
		return text(f) !== '' && Number.isFinite(n) ? n : 8;
	});
	const textSetting = (attr: 'timeformat' | 'currency') => async (typed: string) => {
		const e = textSettingEdit(attr, typed);
		return e === null ? false : ok(actions.edit(e));
	};

	// The move preference lives in this browser's storage; the sheet reads it when it opens.
	let pref = $state<MoveKind | null>(null);
	$effect(() => {
		if (open) pref = app.edits?.movePreference ?? null;
	});
	function choose(kind: MoveKind | null): void {
		app.edits?.setMovePreference(kind);
		pref = kind;
	}
	const CHOICES: ReadonlyArray<{ kind: MoveKind | null; label: string }> = [
		{ kind: null, label: P.move.ask },
		{ kind: 'gap', label: P.move.gap },
		{ kind: 'start', label: P.move.start },
	];

	// The end as a date or as a length: as the plan writes it, until the link under it is pressed.
	let endAs = $state<'date' | 'length' | null>(null);
	const written = $derived(details?.end?.startsWith('+') ? 'length' : 'date');
	const endKind = $derived(endAs ?? written);
	const commitEnd = async (typed: string): Promise<boolean> => {
		// A date in place of a length: with its dash, or the edit would keep the length (types.ts).
		const toDate = endKind === 'date' && written === 'length';
		const applied = await commit('end')(toDate ? `- ${typed}` : typed);
		if (applied) endAs = null;
		return applied;
	};

	// The short rows (a sheet). Each opening starts with all of them closed.
	const rows = $derived(details ? projectRows({ d: details, week, move: pref }) : null);
	const opened = new SvelteSet<ProjectRow>();
	const added = new SvelteSet<ProjectRow>();
	$effect(() => {
		if (open) return;
		opened.clear();
		added.clear();
		endAs = null;
	});

	onMount(() => () => (app.inspector.projectReady = false));
	$effect(() => {
		app.inspector.projectReady = !sheet;
	});
</script>

{#snippet dateField(
	label: string,
	value: string,
	id: string,
	disabled: boolean,
	describedby: string | undefined,
	oncommit: (t: string) => Promise<boolean>,
	required = true,
)}
	<DateInput {id} name={label} {value} {disabled} {describedby} {required} {oncommit} />
{/snippet}

{#snippet editor(key: ProjectRow)}
	{#if details === null}
		<!-- Nothing to edit: the sheet says so. -->
	{:else if key === 'dates'}
		<div class="frame" class:short={sheet}>
			<Field
				label={P.start}
				state={details.frameAt.kind === 'own' && details.start === null
					? { kind: 'text-only', reason: 'unreadable', at: details.frameAt.at }
					: undefined}
				onshow={showInText}
			>
				{#snippet children({ id, disabled, describedby })}
					{@render dateField(
						P.start,
						details.start ?? '',
						id,
						disabled,
						describedby,
						commit('start'),
					)}
				{/snippet}
			</Field>
			<Field label={P.end} hint={endKind === 'length' ? P.endHint : null}>
				{#snippet children({ id, disabled, describedby })}
					{#if endKind === 'length'}
						<CommitInput
							{id}
							value={written === 'length' ? (details.end ?? '') : ''}
							{disabled}
							{describedby}
							mono
							placeholder="+17w"
							oncommit={commitEnd}
						/>
					{:else}
						{@render dateField(
							P.end,
							written === 'date' ? (details.end ?? '') : '',
							id,
							disabled,
							describedby,
							commitEnd,
						)}
					{/if}
					{#if details.end !== null}
						<button
							type="button"
							class="link"
							onclick={() => (endAs = endKind === 'length' ? 'date' : 'length')}
						>
							{endKind === 'length' ? P.useDate : P.useLength}
						</button>
					{/if}
				{/snippet}
			</Field>
		</div>
	{:else if key === 'now'}
		<Field label={P.now} state={details.now} hint={P.nowHint} onshow={showInText}>
			{#snippet children({ id, disabled, describedby })}
				{@render dateField(
					P.now,
					text(details.now),
					id,
					disabled,
					describedby,
					commit('now'),
					false,
				)}
			{/snippet}
		</Field>
	{:else if key === 'timezone'}
		<Field
			label={P.timezone}
			state={details.timezone}
			hint={sheet ? P.timezoneHint : null}
			onshow={showInText}
		>
			{#snippet children({ id, disabled, describedby })}
				<CommitInput
					{id}
					value={text(details.timezone)}
					{disabled}
					{describedby}
					placeholder="Europe/Berlin"
					list="{uid}-zones"
					oncommit={commit('timezone')}
				/>
				<datalist id="{uid}-zones">
					{#each zones as z (z)}<option value={z}></option>{/each}
				</datalist>
			{/snippet}
		</Field>
	{:else if key === 'hours'}
		<fieldset class="inner" disabled={frameOff !== null}>
			{#if week}
				<WorkingHoursEditor
					scope={{ kind: 'project' }}
					who={details.name ?? P.title}
					reading={week}
				/>
			{/if}
		</fieldset>
	{:else if key === 'daily'}
		<fieldset class="inner" disabled={frameOff !== null}>
			<Field
				label={F.dailyHours}
				state={details.dailyHours}
				hint={F.dailyHoursHint}
				onshow={showInText}
			>
				{#snippet children({ id, disabled, describedby })}
					<Stepper
						{id}
						text={text(details.dailyHours) || '8'}
						value={dailyValue}
						format={(n) => String(Math.round(n * 100) / 100)}
						min={0.25}
						step={0.5}
						what={F.dailyHours}
						{disabled}
						{describedby}
						onpress={daily.press}
						onend={daily.end}
						oncommit={daily.type}
					/>
				{/snippet}
			</Field>
		</fieldset>
	{:else if key === 'week'}
		<fieldset class="inner" disabled={frameOff !== null}>
			<label class="choice" for="{uid}-week">
				<input
					id="{uid}-week"
					type="checkbox"
					role="switch"
					checked={details.weekStartsMonday}
					aria-describedby="{uid}-week-note"
					onchange={async (e) => {
						const box = e.currentTarget;
						const applied = await ok(actions.edit(weekStartEdit(box.checked)));
						if (!applied) box.checked = details.weekStartsMonday;
					}}
				/>
				<span>{F.weekStart}</span>
			</label>
			<p class="note week" id="{uid}-week-note">{F.weekStartHint}</p>
		</fieldset>
	{:else if key === 'move'}
		<fieldset class="inner" aria-describedby="{uid}-move-note">
			<legend class:sr-only={sheet}>{P.move.title}</legend>
			<p class="note" id="{uid}-move-note">{P.move.description}</p>
			<div class="choices">
				{#each CHOICES as c (c.kind ?? 'ask')}
					<label class="choice">
						<input
							type="radio"
							name="{uid}-move"
							value={c.kind ?? 'ask'}
							checked={pref === c.kind}
							disabled={app.edits === null}
							onchange={() => choose(c.kind)}
						/>
						<span>{c.label}</span>
					</label>
				{/each}
			</div>
			<p class="note">{P.move.note}</p>
		</fieldset>
	{:else}
		{@const money = key === 'currency'}
		<fieldset class="inner" disabled={frameOff !== null}>
			<Field
				label={money ? F.currency : F.timeformat}
				state={details[key]}
				hint={money ? F.currencyHint : F.timeformatHint}
				onshow={showInText}
			>
				{#snippet children({ id, disabled, describedby })}
					<CommitInput
						{id}
						value={text(details[key])}
						{disabled}
						{describedby}
						mono
						placeholder={money ? 'EUR' : '%Y-%m-%d'}
						oncommit={textSetting(key)}
					/>
				{/snippet}
			</Field>
		</fieldset>
	{/if}
{/snippet}

{#snippet name()}
	<Field label={P.name}>
		{#snippet children({ id, describedby })}
			<CommitInput {id} value={details?.name ?? ''} {describedby} oncommit={commit('name')} />
		{/snippet}
	</Field>
{/snippet}

{#snippet content()}
	{#if details === null || rows === null}
		<p class="note">{P.noHeader}</p>
		{@render editor('move')}
	{:else}
		{#if frameOff}
			<!-- The project header is written with a macro: the frame's settings cannot be written into it. -->
			<div class="off">
				<p class="note">{S.textOnly[frameOff.reason]}</p>
				<button type="button" class="link" onclick={() => showInText(frameOff.at)}>
					{S.showInText}
				</button>
			</div>
		{/if}
		{#if sheet}
			<div class="who" data-beside>{@render name()}</div>
			<ShortRows {rows} open={opened} {added} {editor} />
		{:else}
			<div class="columns">
				<div class="column" data-beside>
					{@render name()}
					{#each ['dates', 'now', 'timezone', 'timeformat', 'currency'] as const as key (key)}
						{@render editor(key)}
					{/each}
				</div>
				<div class="column" data-beside data-week>
					{#each ['hours', 'daily', 'week'] as const as key (key)}
						{@render editor(key)}
					{/each}
				</div>
			</div>
			<div class="move">{@render editor('move')}</div>
		{/if}
	{/if}
{/snippet}

{#if sheet}
	<Sheet {open} side="bottom" title={P.title} onclose={() => (app.inspector.projectOpen = false)}>
		{@render content()}
	</Sheet>
{:else}
	<Popover
		id={PROJECT_POPOVER}
		title={P.title}
		dialog
		placement="anchor"
		align="end"
		width="54rem"
		testid="project-settings"
		bind:open={app.inspector.projectOpen}
	>
		{@render content()}
	</Popover>
{/if}

<style>
	.note {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.who {
		margin-block-end: var(--space-3);
	}
	.off {
		display: grid;
		gap: var(--space-1);
		margin-block-end: var(--space-3);
	}
	/* The dropdown: the plan's fields, and its week beside them. */
	.columns {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-6);
		padding-block-start: var(--space-2);
	}
	.column {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-inline-size: 0;
	}
	.move {
		margin-block-start: var(--space-4);
		padding-block-start: var(--space-3);
		border-block-start: 1px solid var(--color-border);
	}
	.frame {
		display: grid;
		gap: var(--space-3);
	}
	/* In a row of the sheet the two dates need their names (the row says only "Dates"). */
	.frame.short :global(label) {
		position: static;
		inline-size: auto;
		block-size: auto;
		clip-path: none;
	}
	/* Under the switch's words. */
	.week {
		margin-block-start: calc(-1 * var(--space-1));
		padding-inline-start: calc(1.25rem + var(--space-3));
	}
	.inner {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		column-gap: var(--space-6);
	}
	.choice {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.choice input {
		flex: none;
		inline-size: 1.25rem;
		block-size: 1.25rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.choice:has(input:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-md);
	}
	.link {
		justify-self: start;
		align-self: flex-start;
		min-block-size: 24px;
		padding: 0 2px;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-xs);
		text-decoration: underline;
		cursor: pointer;
	}
	.link:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		.choice,
		.link {
			min-block-size: var(--size-tap);
		}
	}
</style>
