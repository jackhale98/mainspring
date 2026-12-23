<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The plan's baselines, or its scenarios, in a row of the plan's settings (ADR-0026): each a line that opens
	in place to its new name and "Delete", and under them the field for one more, with a name in it already.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import {
		addScenario,
		change as edit,
		setBaseline,
		type ManageIntent,
		type Problem,
	} from '../../lib/state/scenario-edits';
	import { scenariosStrings as S } from '../../lib/strings-scenarios';
	import Icon from '../Icon.svelte';

	let { app, kind }: { app: AppState; kind: 'baseline' | 'scenario' } = $props();
	const uid = $props.id();
	const s = $derived(app.scenarios);
	const declared = $derived(app.index?.scenarios ?? []);
	const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
	const items = $derived(
		kind === 'baseline'
			? s.baselines.map((b) => ({
					id: b.id,
					name: b.name,
					facts: S.setOn(day.format(b.at * 60_000)),
					fixed: false,
				}))
			: declared.map((x) => {
					const up = declared.find((y) => y.id === x.parent);
					const facts = up ? S.under(up.name ?? up.id) : '';
					return { id: x.id, name: x.name ?? x.id, facts, fixed: !up };
				}),
	);
	const next = $derived.by(() => {
		const name = kind === 'baseline' ? S.newBaseline : S.newScenario;
		// The first scenario below the plan's own one is the first what-if.
		let n = kind === 'baseline' ? items.length + 1 : Math.max(1, items.length);
		while (items.some((x) => x.name === name(n))) n++;
		return name(n);
	});

	let typed = $state<string | null>(null);
	let opened = $state<string | null>(null);
	let name = $state('');
	let busy = $state(false);
	let root: HTMLElement | undefined = $state();
	/** Where the last answer is shown: a line's id, or '' for the field of a new one. */
	let wrong = $state<{ at: string; text: string } | null>(null);

	async function run(at: string, ask: () => Promise<Problem>, gone = false): Promise<void> {
		if (busy) return;
		busy = true;
		wrong = null;
		const o = await ask();
		busy = false;
		if (o === null) {
			if (at === '') typed = null;
			else {
				// The field that had the focus goes: to its line, or as that goes too, to the button at the foot.
				opened = null;
				await tick();
				root?.querySelector<HTMLElement>(gone ? '.primary' : `[data-item="${at}"] .row`)?.focus();
			}
		} else wrong = { at, text: o };
	}
	const add = (): Promise<void> => {
		const x = (typed ?? next).trim() || next;
		return run('', () => (kind === 'baseline' ? setBaseline(app, x) : addScenario(app, x)));
	};
	const change = (i: ManageIntent): Promise<void> =>
		run(i.id, () => edit(app, i), i.type.startsWith('delete'));
	const rename = (id: string): Promise<void> | void => {
		const x = name.trim();
		if (x !== '')
			return change({
				type: kind === 'baseline' ? 'renameBaseline' : 'renameScenario',
				id,
				name: x,
			});
	};
</script>

{#snippet problem(at: string)}
	{#if wrong?.at === at}<p class="wrong" role="alert">{wrong.text}</p>{/if}
{/snippet}

<div class="manage" data-testid="manage-{kind}" bind:this={root}>
	{#if items.length > 0}
		<ul>
			{#each items as x (x.id)}
				<li data-item={x.id}>
					<button
						type="button"
						class="row"
						aria-expanded={opened === x.id}
						onclick={() => {
							opened = opened === x.id ? null : x.id;
							name = x.name;
							wrong = null;
						}}
					>
						<span><span class="name">{x.name}</span><span class="facts">{x.facts}</span></span>
						<Icon name="chevronDown" size={14} />
					</button>
					{#if opened === x.id}
						<form
							onsubmit={(e) => {
								e.preventDefault();
								void rename(x.id);
							}}
						>
							<label for="{uid}-{x.id}">{S.name}</label>
							<input
								id="{uid}-{x.id}"
								bind:value={name}
								disabled={app.readOnly}
								autocomplete="off"
							/>
							{@render problem(x.id)}
							<div class="acts">
								<button type="submit" disabled={app.readOnly || name.trim() === x.name}
									>{S.rename}</button
								>
								{#if !x.fixed}
									<button
										type="button"
										disabled={app.readOnly}
										onclick={() =>
											void change({
												type: kind === 'baseline' ? 'deleteBaseline' : 'deleteScenario',
												id: x.id,
											})}>{S.delete}</button
									>
								{/if}
							</div>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	<form
		class="new"
		onsubmit={(e) => {
			e.preventDefault();
			void add();
		}}
	>
		<label for="{uid}-new">{S.newOne[kind]}</label>
		<input
			id="{uid}-new"
			value={typed ?? next}
			oninput={(e) => (typed = e.currentTarget.value)}
			disabled={app.readOnly}
			autocomplete="off"
		/>
		{@render problem('')}
		<button
			type="submit"
			class="primary"
			data-testid={kind === 'baseline' ? 'set-baseline' : 'add-scenario'}
			disabled={app.readOnly}>{kind === 'baseline' ? S.set : S.add}</button
		>
	</form>
</div>

<style>
	.manage {
		display: grid;
		gap: var(--space-4);
		font-size: var(--text-sm);
		line-height: var(--leading);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		border-block-end: 1px solid var(--color-border);
	}
	form {
		display: grid;
		gap: var(--space-2);
		justify-items: start;
	}
	li form {
		padding-block: var(--space-1) var(--space-4);
	}
	label,
	.facts {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.name {
		display: block;
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	input {
		box-sizing: border-box;
		inline-size: 100%;
		min-block-size: var(--size-control);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-inset);
		color: var(--color-text);
		font: inherit;
	}
	.wrong {
		margin: 0;
		color: var(--color-ruby-ink);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin-block-start: var(--space-1);
	}
	button {
		min-block-size: var(--size-control);
		padding: var(--space-2) var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: center;
		cursor: pointer;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		inline-size: 100%;
		min-block-size: var(--size-tap);
		padding-inline: var(--space-2);
		border: 0;
		background: none;
		font-weight: 400;
		text-align: start;
	}
	.row :global(.icon) {
		flex: none;
		color: var(--color-text-muted);
	}
	.row[aria-expanded='true'] :global(.icon) {
		rotate: 180deg;
	}
	.row:hover {
		background: var(--color-row-hover);
	}
	.primary {
		margin-block-start: var(--space-1);
		border-color: transparent;
		background: var(--color-accent);
		color: var(--color-accent-text);
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	button:focus-visible,
	input:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button,
		input {
			min-block-size: var(--size-tap);
		}
		input {
			font-size: 16px;
		}
	}
</style>
