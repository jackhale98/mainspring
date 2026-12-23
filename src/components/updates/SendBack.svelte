<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- The reply (ADR-0024 #4): a mail the person's own mail program sends, or text to paste anywhere. -->
<script lang="ts">
	import { updatePageStrings as U } from '../../lib/strings-update-page';
	import { MAX_LINK } from '../../lib/updates/codec';
	import type { Ask } from '../../lib/updates/types';

	let { ask, link }: { ask: Ask; link: string } = $props();
	const uid = $props.id();

	let copied = $state<'yes' | 'no' | null>(null);
	let area: HTMLTextAreaElement | undefined = $state();

	const text = $derived(U.body(ask.planName, link));
	const mail = $derived(
		`mailto:${encodeURIComponent(ask.replyTo).replace('%40', '@')}` +
			`?subject=${encodeURIComponent(U.subject(ask.planName, ask.personName))}` +
			`&body=${encodeURIComponent(text.replaceAll('\n', '\r\n'))}`,
	);

	async function copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			copied = 'yes';
		} catch {
			copied = 'no';
			area?.focus();
			area?.select();
		}
	}
</script>

<section class="send" aria-labelledby="{uid}-how" data-send>
	<h2 id="{uid}-how" tabindex="-1">{U.how}</h2>
	<div class="ways">
		{#if link.length <= MAX_LINK}
			<a class="way" href={mail}>{ask.replyTo ? U.mailTo(ask.replyTo) : U.mail}</a>
		{:else}
			<p>{U.tooLong}</p>
		{/if}
		<button type="button" class="way" onclick={() => void copy()}>{U.copy}</button>
	</div>
	<p role="status">{copied === null ? '' : copied === 'yes' ? U.copied : U.copyFailed}</p>
	{#if copied === 'no'}
		<textarea bind:this={area} readonly rows="4" aria-label={U.replyText} value={text}></textarea>
	{/if}
	<p>{U.again} {U.who}</p>
</section>

<style>
	.send {
		display: grid;
		/* Clear of the bar at the foot. */
		scroll-margin-block-end: 7rem;
		gap: var(--space-3);
		padding: var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
		background: var(--color-surface);
	}
	h2,
	p {
		margin: 0;
	}
	h2 {
		font-size: var(--text-lg);
	}
	p {
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	p:empty {
		display: none;
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
	}
	.way {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-block-size: var(--size-tap);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		text-align: center;
		text-decoration: none;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.way:hover {
		background: var(--color-row-hover);
	}
	textarea {
		inline-size: 100%;
		padding: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
	}
</style>
