<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	A report's page on screen (ADR-0031 #5): in a frame where nothing of it can run (lib/reports/page.ts).
	So the frame cannot tell of a press on a link to another report either: such a link changes the frame's
	own address, which is read here a few times a second. Charts and calendars, which TaskJuggler makes 700
	pixels wide with a scroll bar of their own, take the room there is.
-->
<script lang="ts">
	import { reportOfHash, SANDBOX } from '../../lib/reports/page';

	interface Props {
		/** `screenPage`'s. */
		page: string;
		/** The frame's accessible name. */
		title: string;
		/** A link to another report was pressed. */
		onreport: (id: string) => void;
	}
	let { page, title, onreport }: Props = $props();

	const LOOK_MS = 200;
	let frame: HTMLIFrameElement | undefined = $state();
	let width = $state(0);
	let loaded = $state(0);

	$effect(() => {
		const timer = setInterval(() => {
			const at = frame?.contentWindow?.location;
			let id: string | null = null;
			try {
				id = at ? reportOfHash(at.hash) : null;
			} catch {
				// Not this app's page: nothing here leads to one, and it could not be read.
			}
			if (id === null || !at) return;
			at.replace('about:srcdoc#');
			onreport(id);
		}, LOOK_MS);
		return () => clearInterval(timer);
	});

	$effect(() => {
		const doc = frame?.contentDocument;
		if (loaded === 0 || width === 0 || !doc) return;
		for (const view of doc.querySelectorAll<HTMLElement>('td[rowspan] > div.tabback')) {
			const inner = view.firstElementChild;
			const table = view.closest('.tj_table_frame');
			if (!(inner instanceof (doc.defaultView as Window & typeof globalThis).HTMLElement) || !table)
				continue;
			const beside = table.getBoundingClientRect().width - view.offsetWidth;
			const room =
				doc.documentElement.clientWidth - beside - 2 * table.getBoundingClientRect().left;
			view.style.width = `${Math.min(inner.offsetWidth, Math.max(280, Math.floor(room)))}px`;
		}
	});
</script>

<iframe
	bind:this={frame}
	bind:clientWidth={width}
	sandbox={SANDBOX}
	srcdoc={page}
	{title}
	data-testid="report-frame"
	onload={() => loaded++}
></iframe>

<style>
	/* A report is paper in the dark theme, too: its colors are its own, and the ones it is printed in. */
	iframe {
		display: block;
		inline-size: 100%;
		block-size: 100%;
		border: 0;
		background: #fff;
		color-scheme: light;
	}
</style>
