<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The variance on a phone and a tablet: the list in a sheet, loaded when it is first asked for. The list
	stays while the sheet slides away.
-->
<script lang="ts">
	import type { AppState } from '../../lib/state/app.svelte';
	import { strings } from '../../lib/strings';
	import Sheet from '../Sheet.svelte';
	import VarianceList from './VarianceList.svelte';

	let { app }: { app: AppState } = $props();
	const close = (): void => void (app.scenarios.open = false);
</script>

<Sheet open={app.scenarios.open} side="bottom" title={strings.panels.moved} onclose={close}>
	<VarianceList {app} ongo={close} />
</Sheet>
