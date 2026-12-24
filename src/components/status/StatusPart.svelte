<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The way into status notes (ADR-0029): their one lazy chunk, which the Gantt, the Plan tab, the task's
	details and the Work view load through `LazyMount` when there is something to show.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import StatusBody from './StatusBody.svelte';
	import StatusMark from './StatusMark.svelte';
	import StatusRow from './StatusRow.svelte';
	import StatusSummary from './StatusSummary.svelte';

	type Props =
		| ({ kind: 'mark' } & ComponentProps<typeof StatusMark>)
		| ({ kind: 'summary' } & ComponentProps<typeof StatusSummary>)
		| ({ kind: 'body' } & ComponentProps<typeof StatusBody>)
		| ({ kind: 'row' } & ComponentProps<typeof StatusRow>);
	let props: Props = $props();
</script>

{#if props.kind === 'mark'}
	<StatusMark journal={props.journal} task={props.task} />
{:else if props.kind === 'summary'}
	<StatusSummary app={props.app} task={props.task} />
{:else if props.kind === 'body'}
	<StatusBody app={props.app} task={props.task} onshow={props.onshow} />
{:else}
	<StatusRow app={props.app} task={props.task} place={props.place} onshow={props.onshow} />
{/if}
