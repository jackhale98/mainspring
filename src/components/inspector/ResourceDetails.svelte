<!-- SPDX-License-Identifier: GPL-2.0-or-later 
	Over 400 lines: the fields are one snippet drawn in two layouts, with the edits each one sends beside it.
-->
<!--
	A person's details (phase-3.md 9.6, 7.1 W6 to W8): name and id, group, efficiency (a stepper in
	0.05 steps), rate, e-mail, managers, working hours, leaves and the tasks booked. It only draws what
	lib/resources/person.ts read and sends what the person changes through the edit dispatcher; it
	never changes the schedule. A person declared with a macro is shown read-only with the way to their
	text.

	On a desktop every field is open with its name beside it; in the sheet of a phone or a tablet they
	are short rows that open in place (ShortRows.svelte, lib/resources/person-rows.ts; phase-4.md 39, T41).

	Fields follow the Phase 2 rules: an inherited value says where from (and a value typed here is
	written on the person itself), a text-only one is off with its reason and "Show in text", and every
	field commits on Enter or blur. The efficiency stepper coalesces its presses into one edit (key
	`res:<id>:efficiency`, the cumulative value), so a burst is one undo step. The Group select is the
	same move as dragging the row in the table (`planGroupSelect`), refused as `not-a-group` for a
	person that tasks are allocated to. Move up and Move down are the table's Alt+Shift+Up and Down
	(`stepResourcePlan`, planned on the text now), off where there is no sibling on that side: with the
	group select and Delete they are the table's row actions without a drag or a key (WCAG 2.5.7).
-->
<script lang="ts">
	import { runIntent, runPlan } from '../../lib/calendar/run';
	import { rootsOf, stepTarget } from '../../lib/gantt/reorder';
	import { stepResourcePlan } from '../../lib/resources/plans';
	import { weekOf } from '../../lib/resources/hours';
	import {
		deleteEdit,
		efficiencyEdit,
		emailEdit,
		parseAmount,
		rateEdit,
		renameEdit,
	} from '../../lib/resources/person-edit';
	import type { PersonDetails } from '../../lib/resources/person';
	import { personRows, type PersonRow } from '../../lib/resources/person-rows';
	import { asLogin, LOGIN, logins } from '../../lib/issues/links';
	import { setIn } from '../../lib/inspector/sections';
	import { SvelteSet } from 'svelte/reactivity';
	import { groupChoices, planGroupSelect } from '../../lib/resources/regroup';
	import { readBeforeOf, sameFileBefore } from '../../lib/resources/sites';
	import { hoursText, treeOf } from '../../lib/resources/rows';
	import { gestureStrings, inspectorStrings as S } from '../../lib/strings';
	import { detailStrings as D } from '../../lib/strings-details';
	import { resourceStrings as R } from '../../lib/strings-resources';
	import CommitInput from './CommitInput.svelte';
	import { getInspector } from './context';
	import DetailSection from './DetailSection.svelte';
	import Facts from './Facts.svelte';
	import Field from './Field.svelte';
	import ManagersField from './ManagersField.svelte';
	import ResourceLeaves from './ResourceLeaves.svelte';
	import Select from '../ui/Select.svelte';
	import ShortRows from './ShortRows.svelte';
	import Stepper from './Stepper.svelte';
	import WorkingHoursEditor from './WorkingHoursEditor.svelte';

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

	// --- Group
	const index = $derived(app.index);
	const groups = $derived(
		index
			? [
					{ value: '', label: R.details.groupNone },
					...groupChoices(index, d.id).map((g) => ({
						value: g.id,
						label: `${'– '.repeat(g.level)}${g.name}`,
					})),
				]
			: [{ value: '', label: R.details.groupNone }],
	);
	const regroup = async (to: string): Promise<boolean> => {
		const edits = app.edits;
		const ix = app.index;
		if (!edits || !ix) return false;
		const plan = planGroupSelect(ix, d.id, to === '' ? null : to);
		if (plan.status === 'not-possible') {
			edits.refuse(plan.message, plan.at, ix.version);
			return false;
		}
		const o = await runIntent(edits, plan.intent, plan.label, (m) => globalThis.confirm(m));
		return o.status === 'applied';
	};

	// --- Order among the siblings: where a step up or down has a place on the tree shown.
	const can = $derived.by(() => {
		const nodes = app.outline.resources;
		const tree = treeOf(nodes);
		const roots = rootsOf(
			tree,
			nodes.map((n) => n.key),
		);
		const key = `resource:${d.id}`;
		return {
			up: stepTarget(tree, key, 'up', roots) !== null,
			down: stepTarget(tree, key, 'down', roots) !== null,
		};
	});
	const move = async (step: 'up' | 'down'): Promise<void> => {
		const edits = app.edits;
		if (edits) await runPlan(edits, stepResourcePlan(d.id, step), (m) => globalThis.confirm(m));
	};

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
		const e = deleteEdit(d.id, d.name, app.index);
		if (await ok(actions.edit(e))) app.selection.clear();
	}
	const locked = $derived(d.declaration !== null);

	// --- The short rows (a sheet, T41).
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
	const valueOf = (key: PersonRow): string =>
		[...rows.main, ...rows.other].find((r) => r.key === key)?.value ?? '';
	const open = new SvelteSet<PersonRow>();
	const added = new SvelteSet<PersonRow>();
</script>

{#snippet editor(key: PersonRow)}
	{#if key === 'group'}
		<Field label={F.group}>
			{#snippet children({ id, disabled, describedby })}
				<Select
					{id}
					value={d.group?.id ?? ''}
					options={groups}
					disabled={disabled || locked}
					aria-describedby={describedby}
					onchange={regroup}
				/>
			{/snippet}
		</Field>
		<div class="order" role="group" aria-label={R.details.order}>
			<button
				type="button"
				class="button"
				data-testid="person-up"
				disabled={locked || !can.up}
				onclick={() => move('up')}>{gestureStrings.row.up}</button
			>
			<button
				type="button"
				class="button"
				data-testid="person-down"
				disabled={locked || !can.down}
				onclick={() => move('down')}>{gestureStrings.row.down}</button
			>
		</div>
	{:else if key === 'efficiency'}
		<Field
			label={F.efficiency}
			state={d.efficiency}
			hint={d.efficiency.kind === 'unset' ? R.details.efficiencyHint : null}
			onshow={showInText}
		>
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
	{:else if key === 'rate'}
		<Field
			label={F.rate}
			state={d.rate}
			hint={rateProblem ? R.details.rateInvalid : R.details.rateHint}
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
	{:else if key === 'email'}
		<Field label={F.email} state={d.email} hint={R.details.emailHint} onshow={showInText}>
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
	{:else if key === 'login'}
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
	{:else if key === 'managers'}
		<ManagersField {d} />
	{:else if key === 'hours'}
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
	{:else}
		{#if d.booked.length === 0}
			<p class="none">{R.details.booked.none}</p>
		{:else}
			<ul class="booked">
				{#each d.booked as t (t.id)}
					<li>{R.details.booked.item(t.name, hoursText(t.minutes))}</li>
				{/each}
			</ul>
			<p class="none">{R.details.booked.total(hoursText(d.bookedMinutes))}</p>
		{/if}
	{/if}
{/snippet}

<div class="person" data-testid="person-details" data-beside={ctx.short ? undefined : ''}>
	{#if locked}
		<p class="notice">{R.details.declarationTextOnly}</p>
	{/if}
	{#if ctx.short}
		<div class="who" data-beside="sheet">
			<Field label={F.name}>
				{#snippet children({ id, disabled, describedby })}
					<CommitInput
						{id}
						value={name}
						disabled={disabled || locked}
						{describedby}
						oncommit={rename}
					/>
				{/snippet}
			</Field>
			{@render id()}
		</div>
		<ShortRows {rows} {open} {added} {editor} />
		<div class="source lines">
			{@render source()}
			{@render del()}
		</div>
	{:else}
		<div>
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
		<Facts
			testid="person-facts"
			facts={[
				{ label: D.bookedTotal, value: hoursText(d.bookedMinutes) },
				{ label: D.bookedTasks, value: String(d.booked.length) },
				{ label: R.details.section.leaves, value: valueOf('leaves') },
			]}
		/>
		<div class="main">
			{@render editor('group')}
			{@render editor('efficiency')}
		</div>
		<div class="sections">
			<DetailSection name="booked" label={R.details.section.booked} value={valueOf('booked')}>
				{@render editor('booked')}
			</DetailSection>
			{#if week}
				<DetailSection name="hours" label={R.details.section.hours} value={valueOf('hours')}>
					{@render editor('hours')}
				</DetailSection>
			{/if}
			<DetailSection name="leaves" label={R.details.section.leaves} value={valueOf('leaves')}>
				{@render editor('leaves')}
			</DetailSection>
			<DetailSection
				name="contact"
				label={D.contact}
				value={setIn(rows.other, ['rate', 'email', 'login'])}
			>
				{@render editor('rate')}
				{@render editor('email')}
				{#if login !== undefined}{@render editor('login')}{/if}
			</DetailSection>
			<DetailSection name="managers" label={F.managers} value={valueOf('managers')}>
				{@render editor('managers')}
			</DetailSection>
			<DetailSection name="text" label={D.idAndText} value={d.id}>
				{@render id()}
				<div class="source">{@render source()}</div>
			</DetailSection>
		</div>
		<div class="source">{@render del()}</div>
	{/if}
	<p class="none">{R.details.delHint}</p>
</div>

{#snippet id()}
	<p class="id"><span class="k">{F.id}</span> <code>{d.id}</code></p>
{/snippet}
{#snippet del()}
	<button type="button" class="button danger" data-testid="person-delete" onclick={remove}>
		{d.isGroup ? R.details.delGroup : R.details.del}
	</button>
{/snippet}
{#snippet source()}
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
{/snippet}

<style>
	.person {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.parents {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.main {
		display: grid;
		gap: var(--space-3);
	}
	.sections {
		border-block-end: 1px solid var(--color-border);
	}
	.who {
		display: grid;
		gap: var(--space-2);
	}
	/* In line with the name above it (Field.svelte, `data-beside`). */
	.id {
		display: grid;
		grid-template-columns: var(--beside) minmax(0, 1fr);
		column-gap: var(--space-3);
		align-items: baseline;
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
	.booked {
		margin: 0;
		padding-inline-start: var(--space-4);
		font-size: var(--text-sm);
	}
	.order {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin-block-start: var(--space-3);
	}
	.order .button {
		padding-inline: var(--space-3);
		border-radius: var(--radius-md);
		white-space: nowrap;
	}
	/* In the side panel: two words under the group's list, quieter than the fields. */
	.person[data-beside] .order {
		gap: var(--space-4);
		margin-block-start: calc(-1 * var(--space-2));
		padding-inline-start: calc(var(--beside) + var(--space-3));
	}
	.person[data-beside] .order .button {
		inline-size: auto;
		min-block-size: 1.75rem;
		padding-inline: 2px;
		border: 0;
		background: none;
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 400;
	}
	.person[data-beside] .order .button:hover:not(:disabled) {
		text-decoration: underline;
	}
	.person[data-beside] .order .button:disabled {
		color: var(--color-text-muted);
	}
	.button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	/* In the side panel: words, as its other actions. */
	.source {
		display: grid;
		justify-items: start;
	}
	.source:not(.lines) .button {
		padding-inline: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-accent);
		font-weight: 600;
	}
	.source:not(.lines) .danger {
		color: var(--color-ruby-ink);
	}
	.source:not(.lines) .button:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	/* In the sheet: one list with the settings above, not a group of buttons. */
	.source.lines {
		justify-items: stretch;
		border-block-start: 1px solid var(--color-border);
	}
	.source.lines .button {
		min-block-size: 3rem;
		padding-inline: 0;
		border: 0;
		border-block-end: 1px solid var(--color-border);
		border-radius: 0;
		background: transparent;
		font-size: inherit;
		text-align: start;
	}
	.button {
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
	}
	.button:hover:not(:disabled) {
		background: var(--color-row-hover);
	}
	.button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
</style>
