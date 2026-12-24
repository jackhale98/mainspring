<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The mark beside the name of a task or a group above the lowest level, on the Gantt, the Plan tab,
	the board and My work (ADR-0029). The level is the engine's (`journal.alerts`); its name is the mark's
	title and accessible name, with the newest note behind it.
-->
<script lang="ts">
	import type { JournalResult } from '../../engine/protocol';
	import { journalLevels } from '../../lib/status/levels';
	import { levelLine, levelSource } from '../../lib/status/notes';
	import { plainWords } from '../../lib/tjp/edit/status-text';
	import LevelShape from './LevelShape.svelte';

	let { journal, task, id }: { journal: JournalResult; task: string; id?: string } = $props();

	const level = $derived(
		Object.hasOwn(journal.alerts, task)
			? journalLevels(journal).find((l) => l.id === journal.alerts[task])
			: undefined,
	);
	const title = $derived.by(() => {
		if (!level) return '';
		const headline = levelSource(journal, task)?.entry.headline;
		return levelLine(level.name, headline === undefined ? null : plainWords(headline));
	});
</script>

{#if level}
	<span class="status-mark" {id} role="img" aria-label={title} {title} data-level={level.id}>
		<LevelShape {level} />
	</span>
{/if}

<style>
	.status-mark {
		flex: none;
		display: inline-grid;
		place-items: center;
		vertical-align: -0.125em;
	}
	/* On a phone's Gantt the name column is narrow: a smaller mark that reaches into the space around it,
	   so that the name gives up no more than 9 px. */
	@media (max-width: 599px) {
		:global([data-col='name']) > .status-mark {
			margin-inline: -2px -5px;
		}
		:global([data-col='name']) > .status-mark :global(svg) {
			inline-size: 0.75rem;
			block-size: 0.75rem;
		}
	}
</style>
