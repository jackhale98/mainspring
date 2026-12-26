<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The scenario on screen, beside the plan's name or on a phone over its finish date (phase-5.md sections 5.5
	and 12): every view shows it and edits are made in it, so it is always in sight. A plan with one scenario
	has it once it has a baseline, and then it says what it is compared with. It opens a card with every
	scenario and the day it finishes, "Compare with" (ADR-0026 #7), and the way to the list of what moved.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { chipStrings as S, strings } from '../../lib/strings';
	import Icon from '../Icon.svelte';
	import LazyMount from '../app/LazyMount.svelte';
	import Popover from '../ui/Popover.svelte';

	interface Props {
		app: AppState;
		/** On a phone it stands over the day this scenario finishes, in the place of the word "Finish". */
		finish?: string | undefined;
		outdated?: boolean | undefined;
	}
	let { app, finish, outdated = false }: Props = $props();
	const id = $props.id();
	const s = $derived(app.scenarios);
	let open = $state(false);

	const many = $derived(s.list.length > 1);
	const to = $derived(s.reference);
	const label = $derived(many ? s.nameOf(s.shown) : to ? S.versus(to.name) : S.compareShort);
</script>

<button
	type="button"
	class="chip"
	class:dated={finish !== undefined}
	data-testid="scenario-chip"
	aria-haspopup="dialog"
	aria-expanded={open}
	popovertarget="scenario-{id}"
>
	<span class="box">
		{#if many}<span class="sr-only">{S.chip}</span>{/if}
		<span class="name">{label}</span>
		<Icon name="chevronDown" size={13} />
	</span>
	{#if finish}
		<span class="day" class:outdated data-testid="topbar-finish">
			<span class="sr-only">{strings.status.finish}</span>
			<time datetime={app.run?.finish?.date}>{finish}</time>
		</span>
	{/if}
</button>
<Popover
	id="scenario-{id}"
	title={many ? S.title : S.compare}
	dialog
	testid="scenario-card"
	placement="anchor"
	width="20rem"
	bind:open
>
	<!-- Its content comes when it is first opened: the first load needs the button alone. -->
	<LazyMount
		when={open}
		load={() => import('./ScenarioCard.svelte')}
		props={{ app, close: () => (open = false) }}
		onfail={() => app.edits?.say(strings.keep.loadFailed, true)}
	/>
</Popover>

<style>
	button {
		font: inherit;
		color: var(--color-text);
		cursor: pointer;
	}
	.chip {
		display: inline-flex;
		flex: none;
		align-items: center;
		max-inline-size: min(12rem, 40%);
		min-block-size: var(--size-control);
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.box {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-inline-size: 0;
		block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}
	/* A phone's: two lines as the finish date has, all of it to press. */
	.chip.dated {
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		inline-size: 100%;
		max-inline-size: none;
		min-block-size: var(--size-tap);
		font-size: 13px;
		line-height: 1.25;
		text-align: start;
	}
	.dated .box {
		max-inline-size: 100%;
		block-size: auto;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-accent);
		font-size: var(--text-label);
	}
	.day {
		white-space: nowrap;
	}
	.day.outdated {
		color: var(--color-text-muted);
		font-style: italic;
	}
	@media (max-width: 374px) {
		.day {
			font-size: var(--text-label);
			letter-spacing: -0.01em;
		}
	}
	/* No room for the day, as for the finish date: the name alone, on two lines. */
	@media (max-width: 349px) {
		.day,
		.dated :global(.icon) {
			display: none;
		}
		.chip.dated .name {
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
			white-space: normal;
		}
	}
	.chip .name {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chip :global(.icon) {
		flex: none;
		color: var(--color-text-muted);
	}
	.chip:hover .box {
		background: var(--color-row-hover);
	}
	button:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
</style>
