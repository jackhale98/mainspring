<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What one can do with the report on screen: print it, download it in one of its formats, and add a
	ready-made one to the plan. Narrow, all but Print is in one menu. The buttons have the view's styles.
-->
<script lang="ts">
	import type { ReportFormat } from '../../engine/reports-protocol';
	import { reportsStrings as S } from '../../lib/strings-reports';
	import Icon from '../Icon.svelte';
	import Menu from '../ui/Menu.svelte';

	interface Props {
		narrow: boolean;
		/** The formats to download, the page first. */
		files: readonly ReportFormat[];
		/** The report has a page. */
		printable: boolean;
		/** The page is there. */
		ready: boolean;
		/** Nothing can be made now. */
		busy: boolean;
		/** Null for the plan's own reports: they are in it already. */
		addable: boolean | null;
		onprint: () => void;
		onadd: () => void;
		ondownload: (format: ReportFormat) => void;
	}
	let { narrow, files, printable, ready, busy, addable, onprint, onadd, ondownload }: Props =
		$props();

	const ADD = 'add';
	const items = $derived([
		...files.map((f) => ({
			id: f as string,
			label: narrow ? S.downloadAs(S.formats[f]) : S.formats[f],
		})),
		...(narrow && addable !== null
			? [{ id: ADD, label: S.add, disabled: !addable, separator: true }]
			: []),
	]);
	const pick = (id: string): void => (id === ADD ? onadd() : ondownload(id as ReportFormat));
</script>

{#if printable}
	<button type="button" class="act" disabled={!ready} onclick={onprint}>
		{narrow ? S.printShort : S.print}
	</button>
{/if}
{#if narrow}
	{#if items.length > 0}
		<Menu label={S.more} {items} align="end" sheet onselect={pick}>
			{#snippet trigger({ attrs, toggle })}
				<button
					type="button"
					class="act more"
					aria-label={S.more}
					disabled={busy}
					{...attrs}
					onclick={toggle}><Icon name="more" size={18} /></button
				>
			{/snippet}
		</Menu>
	{/if}
{:else}
	{#if addable !== null}
		<button type="button" class="act" disabled={!addable} onclick={onadd}>{S.add}</button>
	{/if}
	{#if files.length === 1}
		<button
			type="button"
			class="act"
			disabled={busy}
			onclick={() => files[0] && ondownload(files[0])}>{S.download}</button
		>
	{:else if files.length > 1}
		<Menu label={S.download} {items} align="end" onselect={pick}>
			{#snippet trigger({ attrs, toggle })}
				<button type="button" class="act" disabled={busy} {...attrs} onclick={toggle}
					>{S.download}<Icon name="chevronDown" size={14} /></button
				>
			{/snippet}
		</Menu>
	{/if}
{/if}

<style>
	button.act.more {
		inline-size: var(--size-control);
		padding: 0;
	}
</style>
