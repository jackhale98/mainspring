<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Add person and Add group (phase-3.md 7.1 W7): the two buttons that open the add form
	(AddPeopleForm.svelte). They stand at the start of the People view's one row of tools
	(ADR-0025 #6), and above the table on a phone's Team segment.
-->
<script lang="ts">
	import { appKeys } from '../../lib/state/app-keys.svelte';
	import { resourceStrings as R } from '../../lib/strings-resources';
	import Icon from '../Icon.svelte';
	import type { ResourceTable } from './resource-table.svelte';

	interface Props {
		t: ResourceTable;
		/** In the view's bar: Add person is the bar's main button. */
		bar?: boolean;
	}
	let { t, bar = false }: Props = $props();
</script>

<div class="add-people" class:bar role="toolbar" aria-label={R.table.toolbar}>
	<button
		type="button"
		class:main={bar}
		data-testid="add-person-row"
		data-app-key="add"
		title={appKeys.on ? `${R.table.addPerson}${appKeys.hint('add')}` : undefined}
		onclick={() => t.startAdd('person')}
	>
		<Icon name="plus" size={16} stroke={2.2} />{R.table.addPerson}
	</button>
	<button type="button" data-testid="add-group" onclick={() => t.startAdd('group')}>
		<Icon name="plus" size={16} stroke={2.2} />{R.table.addGroup}
	</button>
</div>

<style>
	.add-people {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	button {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-block-size: var(--size-control);
		padding-inline: var(--space-3);
		border: 1px solid var(--color-gantt-border-strong);
		border-radius: var(--radius-pill);
		background: var(--color-gantt-chip);
		color: var(--color-gantt-text);
		font: inherit;
		font-size: var(--text-sm);
		white-space: nowrap;
		cursor: pointer;
	}
	button:hover {
		background: var(--color-gantt-inset);
	}
	button:focus-visible {
		outline: 3px solid var(--color-gantt-accent);
		outline-offset: 2px;
	}
	/* The bar's own chips: the same height and size as the ones beside them. */
	.bar button {
		min-block-size: var(--gantt-chip-height);
		font-size: var(--text-xs);
		font-weight: 500;
		box-shadow: var(--gantt-chip-shadow);
	}
	.bar .main {
		border-color: var(--color-gantt-accent);
		background: var(--color-gantt-accent);
		color: var(--color-gantt-accent-text);
	}
	.bar .main:hover {
		filter: brightness(1.08);
	}
	@media (pointer: coarse) {
		.bar button {
			min-block-size: var(--size-tap);
		}
	}
</style>
