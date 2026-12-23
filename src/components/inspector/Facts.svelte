<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- What the scheduler made of a task or a person, in three short facts at the head of the side panel. -->
<script lang="ts">
	interface Fact {
		label: string;
		value: string | null | undefined;
		/** The value in full, for a tooltip. */
		full?: string | undefined;
		critical?: boolean;
	}
	let { facts, testid }: { facts: readonly Fact[]; testid: string } = $props();
</script>

<dl data-testid={testid}>
	{#each facts as f (f.label)}
		<div>
			<dt>{f.label}</dt>
			<dd class:critical={f.critical} title={f.full}>{f.value}</dd>
		</div>
	{/each}
</dl>

<style>
	dl {
		display: grid;
		grid-template-columns: repeat(3, auto);
		justify-content: space-between;
		gap: var(--space-3);
		margin: 0;
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-surface-sunken);
	}
	dt {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		white-space: nowrap;
	}
	dd {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.critical {
		color: var(--color-ruby-ink);
	}
</style>
