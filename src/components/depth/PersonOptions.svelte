<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A person's options on a task (phase-5.md release 6), opened under the chips by the chip's name:
	alternatives, how TaskJuggler chooses among them (only with one), whether it is the same person
	throughout and whether they are required. Every change is planned from the text as it then is
	(lib/inspector/person-options.ts), so two quick ones both stay.
-->
<script lang="ts">
	import {
		addAlternative,
		allocationPlan,
		chooseBy,
		DEFAULT_SELECT,
		dispatchOptions,
		removeAlternative,
		SELECT_MODES,
		setFlag,
		type OptionChange,
		type PersonChip,
	} from '../../lib/inspector/person-options';
	import { assignable } from '../../lib/inspector/task';
	import { inspectorStrings as S } from '../../lib/strings';
	import { fieldStrings as T } from '../../lib/strings-details';
	import type { TaskId } from '../../lib/tjp/index';
	import { getInspector } from '../inspector/context';
	import Select from '../ui/Select.svelte';

	let { id, task, person }: { id: string; task: TaskId; person: PersonChip } = $props();
	const { app } = getInspector();
	const P = T.person;

	const o = $derived(person.options);
	const nameOf = (r: string): string => app.index?.resources.get(r)?.name ?? r;
	const free = $derived(
		app.index
			? assignable(app.index).filter((r) => r.id !== person.id && !o?.alternatives.includes(r.id))
			: [],
	);

	const change = (c: OptionChange, label: string): Promise<boolean> =>
		app.edits
			? dispatchOptions(app.edits, allocationPlan(task, person.id, c, label), (affects) =>
					window.confirm(S.confirmShared(affects.join(', '))),
				)
			: Promise.resolve(false);
	const modeName = (m: string): string => P.select[m as keyof typeof P.select] ?? m;

	async function flag(
		e: Event & { currentTarget: HTMLInputElement },
		key: 'persistent' | 'mandatory',
	): Promise<void> {
		const box = e.currentTarget;
		const on = box.checked;
		const said = P[`${key}${on ? 'On' : 'Off'}`](person.name);
		if (!(await change(setFlag(key, on), said))) box.checked = o?.[key] ?? false;
	}
</script>

{#if o}
	<div class="options" {id} role="group" aria-label={P.options(person.name)}>
		<div class="part">
			<span class="k" id="{id}-alt">{P.alternatives}</span>
			{#if o.alternatives.length > 0}
				<ul class="chips" aria-labelledby="{id}-alt">
					{#each o.alternatives as r (r)}
						<li class="chip">
							<span>{nameOf(r)}</span>
							<button
								type="button"
								class="x"
								aria-label={P.removeAlternative(nameOf(r))}
								title={P.removeAlternative(nameOf(r))}
								onclick={() => void change(removeAlternative(r), P.removed(person.name, nameOf(r)))}
								>×</button
							>
						</li>
					{/each}
				</ul>
			{/if}
			{#if free.length > 0}
				<Select
					aria-label={P.addAlternative}
					data-testid="add-alternative"
					value=""
					options={[
						{ value: '', label: P.addAlternative },
						...free.map((r) => ({ value: r.id, label: r.name })),
					]}
					onchange={async (v, select) => {
						if (v !== '') await change(addAlternative(v), P.added(person.name, nameOf(v)));
						select.value = '';
					}}
				/>
			{/if}
		</div>
		{#if o.alternatives.length > 0}
			<label class="part">
				<span class="k">{P.chooseBy}</span>
				<Select
					data-testid="choose-by"
					value={o.select ?? DEFAULT_SELECT}
					options={[...SELECT_MODES]
						.sort((a, b) => Number(b === DEFAULT_SELECT) - Number(a === DEFAULT_SELECT))
						.map((m) => ({ value: m, label: modeName(m) }))}
					onchange={(v) => change(chooseBy(v), P.chosen(person.name, modeName(v)))}
				/>
			</label>
		{/if}
		<div>
			<label class="check">
				<input type="checkbox" checked={o.persistent} onchange={(e) => flag(e, 'persistent')} />
				{P.persistent}
			</label>
			<label class="check">
				<input type="checkbox" checked={o.mandatory} onchange={(e) => flag(e, 'mandatory')} />
				{P.mandatory}
			</label>
		</div>
	</div>
{/if}

<style>
	.options {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
		font-size: var(--text-sm);
	}
	.part {
		display: grid;
		gap: var(--space-1);
	}
	.k {
		color: var(--color-text-muted);
		font-size: var(--text-label);
		font-weight: 600;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-block-size: 28px;
		padding: 0 var(--space-1) 0 var(--space-3);
		border-radius: var(--radius-pill);
		background: var(--color-badge-bg);
		color: var(--color-badge-text);
	}
	.x {
		inline-size: 24px;
		block-size: 24px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: inherit;
		font: inherit;
		font-size: 1.1rem;
		line-height: 1;
		cursor: pointer;
	}
	.x:hover {
		background: var(--color-row-hover);
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-control);
	}
	.check input {
		flex: none;
		inline-size: 20px;
		block-size: 20px;
		margin: 0;
		accent-color: var(--color-accent);
	}
	.x:focus-visible,
	.check input:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		.x {
			inline-size: var(--size-tap);
			block-size: var(--size-tap);
		}
		.chip {
			min-block-size: var(--size-tap);
		}
		.check input {
			inline-size: 24px;
			block-size: 24px;
		}
	}
</style>
