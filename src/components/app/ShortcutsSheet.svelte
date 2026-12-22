<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The list of keyboard shortcuts (ADR-0025 #10), a lazy chunk: the app's own and the task list's, in
	one modal sheet. `?`, the Gantt's row menu and Settings open it. The letters can be turned off here
	and in Settings (WCAG 2.1.4). A phone (`phone`) has no app shortcuts and shows the task list's alone.
-->
<script lang="ts">
	import { SHORTCUTS } from '../../lib/gantt/keys';
	import { appKeys } from '../../lib/state/app-keys.svelte';
	import { APP_KEYS, type AppCommand } from '../../lib/state/keys';
	import { gestureStrings } from '../../lib/strings';
	import { keysStrings as S } from '../../lib/strings-keys';
	import Sheet from '../Sheet.svelte';
	import LetterKeys from './LetterKeys.svelte';

	let { phone }: { phone: boolean } = $props();

	const COMMANDS = Object.entries(APP_KEYS) as [AppCommand, readonly string[]][];
</script>

<Sheet
	open={appKeys.listOpen}
	side="bottom"
	title={S.title}
	testid="shortcuts"
	onclose={() => (appKeys.listOpen = false)}
>
	<div class="groups" class:phone>
		{#if !phone}
			<section>
				<h3>{S.app}</h3>
				<p>{S.appHint}</p>
				<dl class:off={!appKeys.on}>
					{#each COMMANDS as [id, keys] (id)}
						<dt>{S.command[id]}</dt>
						<dd>
							{#each keys as key, i (i)}{#if i > 0}{` ${S.then} `}{/if}<kbd>{key}</kbd>{/each}
						</dd>
					{/each}
				</dl>
				<dl>
					{#each S.fixed as [what, keys] (what)}
						<dt>{what}</dt>
						<dd><kbd>{keys}</kbd></dd>
					{/each}
				</dl>
				<LetterKeys />
			</section>
		{/if}
		<section>
			{#if !phone}<h3>{S.tasks}</h3>{/if}
			<p>{S.tasksHint}</p>
			<dl>
				{#each SHORTCUTS as k (k.id)}
					<dt>{gestureStrings.keys.label[k.id]}</dt>
					<dd><kbd>{k.show}</kbd></dd>
				{/each}
			</dl>
		</section>
	</div>
</Sheet>

<style>
	.groups {
		display: grid;
		gap: var(--space-6);
	}
	h3 {
		margin: 0 0 var(--space-1);
		font-size: var(--text-md);
		font-weight: 600;
	}
	p {
		margin: 0 0 var(--space-3);
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	dl {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		margin: 0;
		font-size: var(--text-sm);
	}
	dl + dl {
		margin-block-end: var(--space-4);
	}
	dl.off {
		opacity: 0.6;
	}
	dt,
	dd {
		margin: 0;
		padding-block: 7px;
		border-block-end: 1px solid var(--color-border);
	}
	dd {
		padding-inline-start: var(--space-4);
		color: var(--color-text-muted);
		text-align: end;
		white-space: nowrap;
	}
	kbd {
		padding: 2px 7px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-surface-sunken);
		color: var(--color-text);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
	}
	@media (max-width: 599px) {
		dd {
			white-space: normal;
		}
	}
</style>
