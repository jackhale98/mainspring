<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- The work recorded on a task (RecordWork.svelte): one line for each record, with its removal. -->
<script lang="ts">
	import type { GanttCalendar } from '../../lib/gantt/ticks';
	import { trackingStrings } from '../../lib/strings-tracking';
	import type { RecordLine } from '../../lib/tracking/lines';
	import { recordText } from '../../lib/tracking/record';
	import Icon from '../Icon.svelte';

	interface Props {
		lines: readonly RecordLine[];
		cal: GanttCalendar;
		/** Whose it is: not where the whole form is one person's. */
		named: boolean;
		onremove: (line: RecordLine) => void;
	}
	let { lines, cal, named, onremove }: Props = $props();
	const S = trackingStrings.record;
</script>

<ul aria-label={S.recorded}>
	{#each lines as l (`${l.at.file}:${l.at.from}`)}
		{@const days = recordText(cal, l.start, l.end)}
		<li>
			<span
				>{#if named}<b>{l.name}</b>{' '}{/if}{days}</span
			>
			<button
				type="button"
				aria-label={S.remove(l.name, days)}
				title={S.remove(l.name, days)}
				onclick={() => onremove(l)}><Icon name="close" size={16} /></button
			>
		</li>
	{/each}
</ul>

<style>
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-block-size: 36px;
		border-block-end: 1px solid var(--color-border);
		font-variant-numeric: tabular-nums;
	}
	b {
		font-weight: 600;
	}
	button {
		display: grid;
		place-items: center;
		inline-size: 36px;
		min-block-size: 36px;
		margin-inline-end: calc(-1 * var(--space-2));
		padding: 0;
		border: 0;
		border-radius: var(--radius-pill);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	button:hover {
		background: var(--color-row-hover);
		color: var(--color-text);
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		li,
		button {
			min-block-size: var(--size-tap);
		}
		button {
			inline-size: var(--size-tap);
		}
	}
</style>
