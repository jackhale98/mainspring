<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	Ask for updates (phase-5.md, release 4a; ADR-0024): the people to ask, each with their link, and
	what someone sent back beside the plan. The shared bottom sheet on every layout, opened by
	`app.updatesAsk`: from the Work view, or by a reply's link. A lazy chunk.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import type { Detent } from '../../lib/inspector/detent';
	import type { AppState } from '../../lib/state/app.svelte';
	import { LayoutState } from '../../lib/state/layout.svelte';
	import { updatesStrings as S } from '../../lib/strings-updates';
	import Sheet from '../Sheet.svelte';
	import AskList from './AskList.svelte';
	import ReplyReview from './ReplyReview.svelte';
	import { UpdatesState } from './updates-state.svelte';

	let { app }: { app: AppState } = $props();
	const layout = new LayoutState();
	onMount(() => () => layout.dispose());
	let detent = $state<Detent | undefined>('full');
	// The app is one object for the life of the shell.
	// svelte-ignore state_referenced_locally
	const u = new UpdatesState(app);
	let body: HTMLElement | undefined = $state();

	$effect(() => {
		const ask = app.updatesAsk;
		if (!ask) return;
		detent = 'full';
		if (ask.reply !== null) untrack(() => void u.read(ask.reply as string));
	});
	/** When the part shown changes, the focus goes to its start. Text that is no reply leaves it in the field. */
	async function show(to: () => void | Promise<unknown>): Promise<void> {
		const was = u.reply;
		await to();
		await tick();
		if (u.reply === was) return;
		body?.focus();
		body?.scrollIntoView({ block: 'start' });
	}
</script>

<Sheet
	open={app.updatesAsk !== null}
	side="bottom"
	title={u.reply ? S.titleFrom(u.review?.person?.name ?? '') : S.title}
	testid="updates-sheet"
	detent={layout.kind === 'phone' ? detent : undefined}
	ondetent={(d) => (detent = d)}
	onclose={() => (app.updatesAsk = null)}
	onleft={() => u.close()}
>
	<div bind:this={body} class="body" tabindex="-1">
		{#if u.reply}
			<ReplyReview {app} {u} back={() => void show(() => u.close())} />
		{:else}
			<AskList {app} {u} read={(text) => void show(() => u.read(text))} />
		{/if}
	</div>
</Sheet>

<style>
	.body {
		font-size: var(--text-sm);
		outline: none;
	}
</style>
