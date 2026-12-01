<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The "New file…" dialog (phase-4.md 21, 28; T27b), the lazy chunk behind the file switcher's "+":
	a bottom Sheet on a tablet and a phone, a Popover beside the "+" on a desktop (its
	`popovertarget`). The form is NewFileForm.svelte in both. `panel` is shared with the switcher:
	`open` is the sheet's state or the popover's first opening, and `ready` tells the switcher that
	its declarative `popovertarget` has a popover to toggle now.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { AppState } from '../lib/state/app.svelte';
	import { newFileStrings as N } from '../lib/strings-newfile';
	import NewFileForm from './NewFileForm.svelte';
	import Sheet from './Sheet.svelte';
	import Popover from './ui/Popover.svelte';

	interface Props {
		app: AppState;
		/** A bottom sheet: the layout is a tablet or a phone, not a desktop. */
		sheet: boolean;
		/** The popover's id: the switcher's `popovertarget`. */
		id: string;
		panel: { open: boolean; ready: boolean };
	}
	let { app, sheet, id, panel }: Props = $props();

	onMount(() => {
		panel.ready = true;
		return () => (panel.ready = false);
	});
	/** Counts the popover's showings, so that the form starts again for each (Popover `onopen`). */
	let showings = $state(0);
	const close = (): void => {
		panel.open = false;
	};
</script>

{#if sheet}
	<Sheet open={panel.open} side="bottom" title={N.title} testid="new-file" onclose={close}>
		<NewFileForm {app} open={panel.open} {showings} onclose={close} />
	</Sheet>
{:else}
	<Popover
		{id}
		title={N.title}
		dialog
		placement="anchor"
		align="start"
		width="26rem"
		testid="new-file"
		bind:open={panel.open}
		onopen={() => showings++}
	>
		<NewFileForm {app} open={panel.open} {showings} onclose={close} />
	</Popover>
{/if}
