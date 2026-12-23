<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A link's type (phase-5.md release 6), in the link's options in a task's details (`inline`) and in
	the link's own details. The plan is scheduled again after a change; where TaskJuggler then reports
	an error, the dispatcher's message says it and undoes the change.
-->
<script lang="ts">
	import { linkTypeEdit, linkTypeOptions, textLinkType } from '../../lib/inspector/link-type';
	import type { LinkFact, LinkType } from '../../lib/inspector/links';
	import { inspectorStrings as S } from '../../lib/strings-inspector';
	import { getInspector } from '../inspector/context';
	import Field from '../inspector/Field.svelte';
	import Select from '../ui/Select.svelte';

	let { link, inline = false }: { link: LinkFact; inline?: boolean } = $props();
	const { app, actions } = getInspector();
	const value = $derived.by(() => {
		const ws = app.workspace?.snapshot();
		return ws && app.index ? textLinkType(ws, app.index, link) : link.type;
	});

	async function choose(value: string): Promise<boolean> {
		const e = linkTypeEdit(link, value as LinkType);
		return e !== null && (await actions.edit(e)).status === 'applied';
	}
</script>

{#snippet select(id: string | undefined)}
	<Select {id} data-testid="link-type" {value} options={linkTypeOptions()} onchange={choose} />
{/snippet}

{#if inline}
	<label class="inline">
		<span>{S.field.type}</span>
		{@render select(undefined)}
	</label>
{:else}
	<Field label={S.field.type}>
		{#snippet children({ id })}{@render select(id)}{/snippet}
	</Field>
{/if}

<style>
	.inline {
		display: flex;
		flex: 1 0 100%;
		align-items: center;
		gap: var(--space-3);
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	/* As wide as "Gap"'s label under it, so the two fields start together. */
	.inline > span:first-child {
		min-inline-size: 2.25rem;
	}
	.inline > :global(.select) {
		flex: 1;
	}
</style>
