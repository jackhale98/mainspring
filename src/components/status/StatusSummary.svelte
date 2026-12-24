<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One line that says the status a task has: the mark, the level and the newest note's words ("Need help ·
	Waiting for parts"), or whose it is for a group ("Need help: Walls"). The value of the "Status" row.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { levelLine } from '../../lib/status/notes';
	import { statusStrings as S } from '../../lib/strings-status';
	import LevelShape from './LevelShape.svelte';
	import { statusRead } from './read.svelte';

	let { app, task }: { app: AppState; task: string } = $props();
	const s = statusRead(
		() => app,
		() => task,
	);
	const line = $derived.by(() => {
		const now = s.current;
		if (!now) return null;
		const level = s.level(now.level);
		const name = level?.name ?? now.level;
		const text =
			now.from === null
				? levelLine(name, now.headline)
				: S.from(name, app.index?.tasks.get(now.from)?.name ?? now.from);
		return { level, text };
	});
</script>

{#if line}
	<span class="summary" title={line.text}>
		{#if line.level}<LevelShape level={line.level} />{/if}
		<span class="words">{line.text}</span>
	</span>
{/if}

<style>
	.summary {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		max-inline-size: 100%;
		vertical-align: middle;
	}
	.words {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
