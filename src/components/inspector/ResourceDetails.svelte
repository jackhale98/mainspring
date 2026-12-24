<!-- SPDX-License-Identifier: GPL-2.0-or-later 
	Over 400 lines: each field is one snippet drawn in two layouts, with the edits it sends beside it.
-->
<!--
	A person's details (phase-3.md 9.6, 7.1 W6 to W8; phase-5.md release 5c): their initials, name and
	group; booked hours, tasks and the next leave; the booked tasks with their hours and dates, each a
	way to the task; then group, efficiency (a stepper in 0.05 steps), and folded rows with the working
	hours, leaves, rate, e-mail and GitHub name, managers, and the id with the way to the text. It only
	draws what lib/resources/person.ts read and sends what the person changes through the edit
	dispatcher; it never changes the schedule. A person declared with a macro is shown read-only with
	the way to their text.

	The same in the side panel of a desktop (named sections, DetailSection) and in the sheet of a phone
	or a tablet (short rows, ShortRows; phase-4.md 39, T41).

	Fields follow the Phase 2 rules: an inherited value says where from (and a value typed here is
	written on the person itself), a text-only one is off with its reason and "Show in text", and every
	field commits on Enter or blur. The efficiency stepper coalesces its presses into one edit (key
	`res:<id>:efficiency`, the cumulative value), so a burst is one undo step. The group and the order
	in it are ResourceMove.svelte's.
-->
<script lang="ts">
	import { weekOf } from '../../lib/resources/hours';
	import {
		deleteEdit,
		readyToDelete,
		efficiencyEdit,
		emailEdit,
		parseAmount,
		rateEdit,
		renameEdit,
	} from '../../lib/resources/person-edit';
	import { isCustom, type RowFact } from '../../lib/inspector/rows';
	import type { PersonDetails } from '../../lib/resources/person';
	import { personRows, type PersonRow } from '../../lib/resources/person-rows';
	import { resourceOrder } from '../../lib/gantt/resource-order';
	import { asLogin, LOGIN, logins } from '../../lib/issues/links';
	import { SvelteSet } from 'svelte/reactivity';
	import { readBeforeOf, sameFileBefore } from '../../lib/resources/sites';
	import { hoursText } from '../../lib/resources/rows';
	import { dayText, nextLeave } from '../../lib/resources/upcoming';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { detailStrings as D, fieldStrings as T } from '../../lib/strings-details';
	import { resourceStrings as R } from '../../lib/strings-resources';
	import CommitInput from './CommitInput.svelte';
	import { getInspector } from './context';
	import { depth, keptExtras } from './depth.svelte';
	import DetailSection from './DetailSection.svelte';
	import Facts from './Facts.svelte';
	import Field from './Field.svelte';
	import ManagersField from './ManagersField.svelte';
	import ResourceLeaves from './ResourceLeaves.svelte';
	import ResourceMove from './ResourceMove.svelte';
	import Avatar from '../work/Avatar.svelte';
	import ShortRows from './ShortRows.svelte';
	import Stepper from './Stepper.svelte';
	import WorkingHoursEditor from './WorkingHoursEditor.svelte';
	import { keepFocus } from './keep-focus';

	interface Props {
		d: PersonDetails;
		/** Opens the Calendar with this person (the shell's). */
		onaddleave: () => void;
	}
	let { d, onaddleave }: Props = $props();
	const ctx = getInspector();
	const { app, actions, showInText } = ctx;
	const F = R.details.field;
	const uid = $props.id();

	const ok = async (p: Promise<{ status: string }>): Promise<boolean> =>
		(await p).status === 'applied';
	const text = (f: PersonDetails['efficiency']): string =>
		f.kind === 'own' || f.kind === 'inherited' ? f.text : '';

	// The name as a value of its own: `d` is a new object whenever the details are read again.
	const name = $derived(d.name);
	const rename = async (typed: string): Promise<boolean> => {
		const t = typed.trim();
		if (t === '' || t === d.name) return false;
		const e = renameEdit(d.id, d.name, t);
		return ok(actions.edit(e));
	};

	const index = $derived(app.index);
	/** Their place among the plan's people; a group has none. It gets no initials. */
	const place = $derived(
		app.outline.resources.filter((n) => n.children.length === 0).findIndex((n) => n.id === d.id),
	);

	// --- What is ahead: the engine's result, as the chart reads it.
	const result = $derived(app.run?.lastGood?.result ?? null);
	const project = $derived(result?.project ?? null);
	const leave = $derived(result ? nextLeave(result, d.id) : null);
	const nextLeaveText = $derived(
		project && leave !== null ? dayText(project, leave) : R.details.none,
	);
	const dates = (t: PersonDetails['booked'][number]): string =>
		// The end is the instant the work stops: the last day worked is the minute before it.
		project ? D.range(dayText(project, t.from), dayText(project, Math.max(t.from, t.to - 1))) : '';

	// --- Efficiency: presses make a burst, each sending the value it reaches.
	const effKey = $derived(`res:${d.id}:efficiency`);
	let last: Promise<{ status: string }> = Promise.resolve({ status: 'cancelled' });
	const efficiency = {
		press: (total: number, base: number): void => {
			last = actions.edit(efficiencyEdit(d, Math.max(0, base + total)), effKey);
		},
		end: async (): Promise<boolean> => {
			actions.flush(effKey);
			return (await last).status === 'applied';
		},
		type: async (typed: string): Promise<boolean> => {
			const n = parseAmount(typed);
			return n === null ? false : ok(actions.edit(efficiencyEdit(d, n)));
		},
	};
	const effText = $derived(text(d.efficiency) || '1');
	const effValue = $derived.by(() => {
		if (d.efficiency.kind === 'text-only') return null;
		const n = Number(effText);
		return Number.isFinite(n) ? n : 1;
	});

	// --- Rate and e-mail
	let rateProblem = $state(false);
	const rate = async (typed: string): Promise<boolean> => {
		const e = rateEdit(d, typed);
		rateProblem = e === null;
		return e === null ? false : ok(actions.edit(e));
	};
	const email = async (typed: string): Promise<boolean> => {
		const e = emailEdit(d, typed);
		return e === null ? false : ok(actions.edit(e));
	};

	// --- Their name on GitHub (phase-5.md, release 3): a custom attribute of the plan's own.
	const login = $derived.by(() => {
		const own = index ? logins(index).get(d.id) : undefined;
		return own ?? (app.planLocation?.kind === 'github' ? null : undefined);
	});
	let wrongLogin = $state<{ typed: string; for: string } | null>(null);
	const loginHere = $derived(`${d.id} ${login ?? ''}`);
	const setLogin = async (typed: string): Promise<boolean> => {
		const to = asLogin(typed);
		wrongLogin =
			to === null && typed.trim() !== '' ? { typed: typed.trim(), for: loginHere } : null;
		if (wrongLogin) return false;
		return ok(
			actions.edit({
				intent: {
					type: 'setCustomAttr',
					kind: 'resource',
					id: d.id,
					attr: LOGIN.id,
					value: to === null ? null : { type: 'text', text: to },
					declare: LOGIN,
				},
				label: {
					text: to === null ? D.loginCleared(d.name) : D.loginSet(d.name, to),
					approx: false,
				},
			}),
		);
	};

	const week = $derived(
		index
			? weekOf(
					index,
					{ kind: 'resource', resource: d.id },
					app.workspace ? readBeforeOf(app.workspace.snapshot().includes) : sameFileBefore,
				)
			: null,
	);

	async function remove(): Promise<void> {
		await readyToDelete();
		const e = deleteEdit(d.id, d.name, app.index);
		if (await ok(actions.edit(e))) app.selection.clear();
	}
	const locked = $derived(d.declaration !== null);

	// --- The folded rows.
	const rows = $derived(
		personRows({
			d,
			week,
			leaves: (index?.leaves ?? [])
				.filter((l) => l.scope.kind === 'resource' && l.scope.resource === d.id)
				.reduce((n, l) => n + l.items.length, 0),
			nameOf: (id) => index?.resources.get(id)?.name ?? id,
			...(login === undefined ? {} : { login }),
		}),
	);
	const readExtras = keptExtras(app);
	const extras = $derived(readExtras('resource', d.id, { login: login !== undefined }));
	/** Release 6's rows follow the leaves; in a sheet they are offered until the plan sets them. */
	const extraRows = $derived<readonly RowFact<PersonRow>[]>(
		extras ? (depth()?.extraRows(extras) ?? []) : [],
	);
	const after = $derived(rows.findIndex((r) => r.key === 'leaves') + 1);
	const sheetRows = $derived({
		main: rows.filter((r) => r.key !== 'text'),
		other: [...extraRows, ...rows.filter((r) => r.key === 'text')],
	});
	/** The panel has the custom fields in one section; a sheet has a row for each. */
	const panelRows = $derived([
		...rows.slice(0, after),
		...extraRows.filter((r) => !isCustom(r.key)),
		...rows.slice(after),
	]);
	const lastRow = $derived(extraRows.findLast((r) => !isCustom(r.key))?.key);
	const open = new SvelteSet<PersonRow>();
	const added = new SvelteSet<PersonRow>();
</script>

{#snippet editor(key: PersonRow)}
	{#if key === 'hours'}
		{#if week}
			<WorkingHoursEditor
				scope={{ kind: 'resource', resource: d.id }}
				who={d.name}
				reading={week}
				from={d.group?.name ?? null}
			/>
		{/if}
	{:else if key === 'leaves'}
		<ResourceLeaves id={d.id} name={d.name} onadd={onaddleave} />
	{:else if key === 'contact'}
		<Field
			label={F.rate}
			state={d.rate}
			hint={rateProblem ? R.details.rateInvalid : null}
			onshow={showInText}
		>
			{#snippet children({ id, disabled, describedby })}
				<CommitInput
					{id}
					value={text(d.rate)}
					disabled={disabled || locked}
					{describedby}
					mono
					inputmode="decimal"
					oncommit={rate}
				/>
			{/snippet}
		</Field>
		<Field label={F.email} state={d.email} onshow={showInText}>
			{#snippet children({ id, disabled, describedby })}
				<CommitInput
					{id}
					value={text(d.email)}
					disabled={disabled || locked}
					{describedby}
					oncommit={email}
				/>
			{/snippet}
		</Field>
		{#if login !== undefined}
			<Field
				label={D.login}
				hint={wrongLogin?.for === loginHere ? D.loginInvalid(wrongLogin.typed) : D.loginHint}
			>
				{#snippet children({ id, disabled, describedby })}
					<CommitInput
						{id}
						value={login ?? ''}
						disabled={disabled || locked}
						{describedby}
						oncommit={setLogin}
					/>
				{/snippet}
			</Field>
		{/if}
	{:else if key === 'managers'}
		<ManagersField {d} />
	{:else if key === 'limits'}
		{@const Depth = depth()}
		{#if Depth && extras}<Depth.Limits facts={extras.limits} />{/if}
	{:else if key === 'shifts'}
		{@const Depth = depth()}
		{#if Depth && extras?.shifts}
			<!-- One form for each person: nothing typed for the last one stays. -->
			{#key d.id}<Depth.Shifts facts={extras.shifts} Hours={WorkingHoursEditor} />{/key}
		{/if}
	{:else if key === 'placeholder'}
		{@const Depth = depth()}
		{#if Depth && extras?.placeholder}<Depth.Placeholder facts={extras.placeholder} />{/if}
	{:else if isCustom(key)}
		{@const Depth = depth()}
		{@const field = extras?.custom.find((f) => `custom:${f.attr}` === key)}
		{#if Depth && field}<Depth.CustomField {field} />{/if}
	{:else}
		<p class="id"><span class="k">{F.id}</span> <code>{d.id}</code></p>
		<div class="source">
			<button type="button" class="button" onclick={() => showInText(d.sym.decl.header)}>
				{S.showInText}
			</button>
			{#if !app.readOnly && d.declaration === null}
				<button
					type="button"
					class="button"
					onclick={() => (app.inspector.moving = { kind: 'resource', id: d.id })}
				>
					{S.moveToFile}
				</button>
			{/if}
		</div>
	{/if}
{/snippet}

<div
	class="person"
	data-testid="person-details"
	data-beside={ctx.short ? undefined : ''}
	{@attach keepFocus}
>
	{#if locked}
		<p class="notice">{R.details.declarationTextOnly}</p>
	{/if}
	<div class="head">
		{#if place >= 0}
			<Avatar
				person={{
					id: d.id,
					name: d.name,
					index: resourceOrder(result).get(d.id) ?? place,
					placeholder: extras?.placeholder?.marked ?? false,
				}}
			/>
		{/if}
		<div class="name">
			<CommitInput
				id="{uid}-name"
				title
				label={F.name}
				value={name}
				disabled={locked}
				oncommit={rename}
			/>
			{#if d.group}<p class="parents">{d.group.name}</p>{/if}
		</div>
	</div>
	<Facts
		testid="person-facts"
		facts={[
			{ label: D.bookedTotal, value: hoursText(d.bookedMinutes) },
			{ label: D.bookedTasks, value: String(d.booked.length) },
			{ label: R.details.nextLeave, value: nextLeaveText },
		]}
	/>
	<section aria-labelledby="{uid}-booked">
		<h3 id="{uid}-booked">{R.details.section.booked}</h3>
		{#if d.booked.length === 0}
			<p class="none">{R.details.booked.none}</p>
		{:else}
			<ul class="tasks">
				{#each d.booked as t (t.id)}
					<li>
						<button type="button" data-task={t.id} onclick={() => ctx.openTask(t.id)}>
							<span class="task">{t.name}</span>
							<span class="hours">{hoursText(t.minutes)}</span>
							<span class="dates">{dates(t)}</span>
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
	<div class="main" data-beside={ctx.short ? 'sheet' : undefined}>
		{#if extras?.placeholder?.marked && extras.placeholder.canReplace}
			{@const Depth = depth()}
			{#if Depth}<Depth.ReplaceWith facts={extras.placeholder} />{/if}
		{/if}
		<ResourceMove {app} id={d.id} group={d.group?.id ?? ''} locked={locked || app.readOnly} />
		<Field label={F.efficiency} state={d.efficiency} onshow={showInText}>
			{#snippet children({ id, disabled, describedby })}
				<Stepper
					{id}
					text={effText}
					value={effValue}
					format={(n) => String(Math.round(n * 100) / 100)}
					min={0}
					step={0.05}
					what={F.efficiency}
					disabled={disabled || locked}
					{describedby}
					onpress={efficiency.press}
					onend={efficiency.end}
					oncommit={efficiency.type}
				/>
			{/snippet}
		</Field>
	</div>
	{#if ctx.short}
		<ShortRows
			rows={sheetRows}
			{open}
			{added}
			{editor}
			multi={(k) => k === 'limits' || k === 'shifts'}
		/>
	{:else}
		<div class="sections">
			{#each panelRows as r (r.key)}
				{#if !isCustom(r.key)}
					<DetailSection
						name={r.key}
						label={r.label}
						value={r.unset && extraRows.includes(r) ? '' : r.value}
					>
						{@render editor(r.key)}
					</DetailSection>
				{/if}
				{#if r.key === lastRow && extras && extras.custom.length > 0}
					{@const Depth = depth()}
					<DetailSection
						name="fields"
						label={T.custom.title}
						value={extras.custom
							.filter((f) => f.summary !== '')
							.map((f) => f.name)
							.join(', ')}
					>
						{#if Depth}
							{#each extras.custom as field (field.attr)}<Depth.CustomField {field} />{/each}
						{/if}
					</DetailSection>
				{/if}
			{/each}
		</div>
	{/if}
	<div>
		<button type="button" class="button danger" data-testid="person-delete" onclick={remove}>
			{d.isGroup ? R.details.delGroup : R.details.del}
		</button>
	</div>
</div>

<style>
	.person {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--space-4);
	}
	.head :global(.avatar) {
		inline-size: 34px;
		block-size: 34px;
		font-size: var(--text-sm);
	}
	.name {
		flex: 1 1 0;
		min-inline-size: 0;
	}
	.parents {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	/* The name's field is 44 px for a finger: the group stays near the name. */
	@media (pointer: coarse) {
		.parents {
			margin-block-start: -0.375rem;
		}
	}
	h3 {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
	}
	.tasks {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.tasks li + li {
		border-block-start: 1px solid var(--color-border);
	}
	.tasks button {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 0 var(--space-3);
		inline-size: 100%;
		min-block-size: var(--size-control);
		padding: var(--space-2) 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		text-align: start;
		cursor: pointer;
	}
	.tasks button:hover {
		background: var(--color-row-hover);
	}
	.task {
		overflow-wrap: anywhere;
		font-weight: 600;
	}
	.hours {
		font-variant-numeric: tabular-nums;
	}
	.dates {
		grid-column: 1 / -1;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.main {
		display: grid;
		gap: var(--space-3);
	}
	.sections {
		border-block-end: 1px solid var(--color-border);
	}
	.id {
		display: flex;
		gap: var(--space-3);
		margin: 0;
		font-size: var(--text-sm);
	}
	.id .k {
		color: var(--color-text-muted);
	}
	code {
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	.notice {
		margin: 0;
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
	}
	.none {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.source {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-4);
	}
	/* Words, as the panel's other actions. */
	.button {
		min-block-size: var(--size-control);
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.button:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.danger {
		color: var(--color-ruby-ink);
	}
	.button:focus-visible,
	.tasks button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
