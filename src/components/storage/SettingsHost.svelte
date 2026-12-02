<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	What App.svelte loads for Settings and the install hint (phase-4.md 9.2, 11.1, 18.21; T17), as one
	lazy piece so that a first load holds one mount for both: the install hint (which decides for
	itself whether anything is to be said) and, once Settings is first asked for, the sheet, which
	is a chunk of its own. It stays mounted, as the other lazy sheets do.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import type { AppUpdates } from '../../lib/state/updates.svelte';
	import { strings } from '../../lib/strings';
	import LazyMount from '../app/LazyMount.svelte';
	import SettingsInstallHint from './SettingsInstallHint.svelte';

	interface Props {
		app: AppState;
		updates?: AppUpdates | undefined;
	}
	let { app, updates }: Props = $props();
</script>

<SettingsInstallHint {app} />
<LazyMount
	when={app.settingsOpen}
	load={() => import('./SettingsSheet.svelte')}
	props={{ app, updates }}
	onfail={() => {
		app.settingsOpen = false;
		app.edits?.say(strings.keep.loadFailed, true);
	}}
/>
