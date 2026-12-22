<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- The switch that turns the app's letter shortcuts off (WCAG 2.1.4), in their list and in Settings. -->
<script lang="ts">
	import { appKeys } from '../../lib/state/app-keys.svelte';
	import { keysStrings as S } from '../../lib/strings-keys';

	const id = $props.id();
</script>

<label>
	<input
		type="checkbox"
		bind:checked={appKeys.on}
		aria-describedby="{id}-hint"
		data-testid="letter-keys"
	/>
	{S.letters}
</label>
<p id="{id}-hint">{S.lettersHint}</p>

<style>
	label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	input {
		flex: none;
		inline-size: 18px;
		block-size: 18px;
		margin: 0;
		accent-color: var(--color-accent);
	}
	p {
		margin: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
</style>
