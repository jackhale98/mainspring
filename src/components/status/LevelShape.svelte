<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The mark of one alert level (lib/status/levels.ts): a shape of its own as well as a colour
	(WCAG 1.4.1). A ring for the lowest, a flag for one between, a filled disc with "!" for the highest.
	Decorative: the words are with whoever shows it. It grows with the text (rem).
-->
<script lang="ts">
	import type { Level } from '../../lib/status/levels';

	let { level }: { level: Level } = $props();
</script>

<svg
	class="shape {level.shape}"
	class:own={level.color !== null}
	style:--level={level.color}
	viewBox="0 0 16 16"
	aria-hidden="true"
	focusable="false"
>
	{#if level.shape === 'ok'}
		<circle class="ring" cx="8" cy="8" r="5.25" />
	{:else if level.shape === 'flag'}
		<path class="pole" d="M3 1.75v13" />
		<path class="fill" d="M3.5 2h11l-3 3.75 3 3.75h-11z" />
	{:else if level.shape === 'square'}
		<rect class="fill" x="2.5" y="2.5" width="11" height="11" rx="2" />
	{:else if level.shape === 'hexagon'}
		<path class="fill" d="M8 1.5 14 4.75v6.5L8 14.5l-6-3.25v-6.5z" />
	{:else}
		<circle class="fill" cx="8" cy="8" r="7" />
		<path class="bang" d="M8 4.25v4.5M8 11.5v.25" />
	{/if}
</svg>

<style>
	.shape {
		flex: none;
		display: block;
		inline-size: 0.875rem;
		block-size: 0.875rem;
		--tone: var(--color-diagnostic-warning);
	}
	.ok {
		--tone: var(--color-status-ok);
	}
	.alert {
		--tone: var(--color-ruby);
	}
	.fill {
		fill: var(--level, var(--tone));
		stroke: var(--level, var(--tone));
		stroke-linejoin: round;
		stroke-width: 1;
	}
	/* A plan's own colour can be close to the ground: its edge keeps the shape to be seen. */
	.own .fill {
		stroke: var(--color-text-muted);
	}
	.ring {
		fill: none;
		stroke: var(--level, var(--tone));
		stroke-width: 2.5;
	}
	.pole {
		stroke: var(--level, var(--tone));
		stroke-width: 1.75;
		stroke-linecap: round;
	}
	.own .pole {
		stroke: var(--color-text-muted);
	}
	.bang {
		fill: none;
		stroke: var(--color-surface);
		stroke-width: 2;
		stroke-linecap: round;
	}
	@media (forced-colors: active) {
		.fill,
		.ring,
		.pole {
			stroke: CanvasText;
		}
		.fill {
			fill: CanvasText;
		}
		.bang {
			stroke: Canvas;
		}
	}
</style>
