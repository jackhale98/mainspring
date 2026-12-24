<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The status date where progress is shown (phase-5.md, release 4): the day everything is measured on, as
	a button, and in its card the plan's `now`, which can be set to a day or taken away again. It is the
	project sheet's own field and edit (lib/inspector/edit.ts). The card also has the freeze (release 10,
	components/freeze): in a frozen plan it takes the field's place.
-->
<script lang="ts">
	import { projectEdit } from '../../lib/inspector/edit';
	import { projectDetails } from '../../lib/inspector/project';
	import { runIntent } from '../../lib/calendar/run';
	import type { AppState } from '../../lib/state/app.svelte';
	import { trackingStrings } from '../../lib/strings-tracking';
	import LazyMount from '../app/LazyMount.svelte';
	import { loadFreeze } from '../freeze/load';
	import DateInput from '../inspector/DateInput.svelte';
	import Popover from '../ui/Popover.svelte';

	interface Props {
		app: AppState;
		/** What the button says: "As of 16 Mar". */
		text: string;
		align?: 'start' | 'end';
	}
	let { app, text, align = 'start' }: Props = $props();
	const S = trackingStrings.statusDate;
	const uid = $props.id();
	let open = $state(false);
	/** Opened once: the card's freeze part is fetched then. */
	let opened = $state(false);
	$effect(() => {
		if (open) opened = true;
	});
	let failed = $state(false);
	/** Only a plan with a `trackingscenario` can be frozen: its button says so instead of the day. */
	const tracked = $derived(
		app.index?.project?.attrs.some((a) => a.keyword === 'trackingscenario') ?? false,
	);

	const field = $derived(
		app.index
			? (projectDetails(app.index, app.workspace, app.run?.indexVersion)?.now ?? null)
			: null,
	);
	const written = $derived(field?.kind === 'own' ? field.text : '');

	async function set(to: string): Promise<boolean> {
		const e = projectEdit('now', to);
		if (!e || !app.edits) return false;
		const r = await runIntent(app.edits, e.intent, e.label, (m) => globalThis.confirm(m));
		return r.status === 'applied';
	}
</script>

{#snippet label()}
	{#if tracked}
		<LazyMount when load={loadFreeze} props={{ app, kind: 'label', fallback: text }} />
	{:else}{text}{/if}
{/snippet}

{#snippet own()}
	{#if field?.kind === 'text-only'}
		<p>{S.textOnly}</p>
	{:else}
		<label class="sr-only" for="{uid}-date">{S.title}</label>
		<DateInput
			id="{uid}-date"
			name={S.title}
			value={written}
			required
			describedby="{uid}-what"
			oncommit={set}
		/>
		{#if written === ''}<p>{S.follows}</p>{:else}
			<button type="button" class="link" onclick={() => void set('')}>{S.follow}</button>
		{/if}
	{/if}
	<p id="{uid}-what">{S.what}</p>
{/snippet}

{#if app.readOnly || !field}
	<span class="day">{@render label()}</span>
{:else}
	<button
		type="button"
		class="day"
		popovertarget="{uid}-card"
		aria-expanded={open}
		aria-haspopup="dialog"
		title={S.change}
		data-testid="status-date"
		><span>{@render label()}</span><span class="sr-only">, {S.change}</span></button
	>
	<Popover
		id="{uid}-card"
		title={S.title}
		dialog
		testid="status-date-card"
		placement="anchor"
		{align}
		foot
		width="19rem"
		bind:open
	>
		<div class="card">
			{#if failed}
				{@render own()}
			{:else}
				<LazyMount
					when={opened}
					load={loadFreeze}
					props={{ app, kind: 'place', field: own }}
					onfail={() => (failed = true)}
				/>
			{/if}
		</div>
	</Popover>
{/if}

<style>
	button.day {
		position: relative;
		min-block-size: var(--status-date-size, 0);
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: inherit;
		cursor: pointer;
	}
	button.day > span:first-child {
		border-block-end: 1px dashed currentColor;
	}
	/* The line it stands in stays as low as text; the finger gets its 44 px all the same. */
	button.day::after {
		content: '';
		position: absolute;
		inset: 50% -8px auto;
		block-size: 28px;
		translate: 0 -50%;
	}
	.card {
		display: grid;
		text-align: start;
		gap: var(--space-3);
	}
	p {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.link {
		justify-self: start;
		min-block-size: 32px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button.day::after {
			block-size: var(--size-tap);
		}
		.link {
			min-block-size: var(--size-tap);
		}
	}
</style>
