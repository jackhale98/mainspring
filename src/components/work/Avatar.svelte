<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- A person as two initials in their colour, as in the Gantt's people picker; a placeholder has a dashed outline. Their name is said beside it. -->
<script lang="ts">
	import { avatarColour, initials } from '../gantt/avatar';
	import type { WorkPerson } from './work-state.svelte';

	let { person }: { person: WorkPerson } = $props();
	const n = $derived(avatarColour(person.index));
</script>

<span
	class="avatar"
	class:open={person.placeholder}
	aria-hidden="true"
	style:--bg="var(--color-gantt-avatar-{n}-bg)"
	style:--ink="var(--color-gantt-avatar-{n}-ink)">{initials(person.name)}</span
>

<style>
	.avatar {
		display: inline-grid;
		place-items: center;
		flex: none;
		inline-size: 22px;
		block-size: 22px;
		border-radius: 50%;
		background: var(--bg);
		color: var(--ink);
		font-size: 10px;
		font-weight: 700;
	}
	.open {
		border: 1px dashed currentcolor;
		background: none;
	}
</style>
