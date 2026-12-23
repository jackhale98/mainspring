<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The update page (ADR-0024): the tasks a manager asks one person about, read from the address, and
	their answers, kept in this browser until they are sent back as a link of their own. Nothing here asks
	a server for anything, so the page works without a connection once it is open.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { browserStorage } from '../../lib/state/storage';
	import { sitePath } from '../../lib/site-path';
	import { updatePageStrings as U } from '../../lib/strings-update-page';
	import { decodeReply, encodeReply, linkOf, readAsk } from '../../lib/updates/codec';
	import {
		answered,
		EMPTY,
		formOf,
		isUpcoming,
		problemsOf,
		readForm,
		replyOf,
		writeForm,
		type Form,
	} from '../../lib/updates/form';
	import type { Ask, AskTask, LinkProblem } from '../../lib/updates/types';
	import SendBack from './SendBack.svelte';
	import TaskCard from './TaskCard.svelte';
	import { longDay } from './days';

	let ask = $state.raw<Ask | null>(null);
	let problem = $state<LinkProblem | null>(null);
	let form = $state.raw<Form>(EMPTY);
	/** The reply's link, once Send back made it; null when an answer changed since. */
	let link = $state<string | null>(null);
	/** Tasks that are not ready to be sent say so, from the first try on. */
	let tried = $state(false);
	let tooLong = $state(false);
	let sentAt = 0;
	let root: HTMLElement | undefined = $state();

	async function open(): Promise<void> {
		const r = await readAsk(location.hash);
		link = null;
		tried = false;
		if (!r.ok) {
			[ask, problem] = [null, r.problem];
			return;
		}
		form = readForm(browserStorage(), r.value);
		[ask, problem] = [r.value, null];
	}
	onMount(() => {
		void open();
		// Another link opened in the same tab changes only what is after the #.
		const again = () => void open();
		addEventListener('hashchange', again);
		return () => removeEventListener('hashchange', again);
	});
	$effect(() => {
		const f = form;
		const a = untrack(() => ask);
		if (a && f !== EMPTY) writeForm(browserStorage(), a, f);
	});

	// A task that starts later keeps its place when it is answered.
	const soon = $derived(ask?.tasks.filter((t) => ask && isUpcoming(ask, t)) ?? []);
	const now = $derived(ask?.tasks.filter((t) => !soon.includes(t)) ?? []);
	const count = $derived(ask ? answered(ask, form).length : 0);
	const empty = $derived(count === 0 && form.note.trim() === '');
	const unready = (t: AskTask) => ask !== null && problemsOf(ask, t, formOf(form, t)).length > 0;

	async function send(): Promise<void> {
		if (!ask) return;
		tried = true;
		if (answered(ask, form).some(unready)) {
			await tick();
			const field = root?.querySelector<HTMLElement>('[data-problem]');
			field?.scrollIntoView({ block: 'center' });
			field?.focus({ preventScroll: true });
			return;
		}
		const sent = form;
		// Of two replies the later one counts, also when they are made within a minute.
		sentAt = Math.max(Math.floor(Date.now() / 60_000), sentAt + 1);
		const text = await encodeReply(replyOf(ask, sent, sentAt));
		// What nobody could read is not sent off: the notes can be too long.
		const readable = (await decodeReply(text)).ok;
		if (form !== sent) return;
		tooLong = !readable;
		if (!readable) return;
		link = linkOf('reply', new URL(sitePath('app/'), location.href).href, text);
		await tick();
		const panel = root?.querySelector<HTMLElement>('[data-send]');
		panel?.scrollIntoView({ block: 'end' });
		panel?.querySelector('h2')?.focus({ preventScroll: true });
	}
	function change(to: Form): void {
		form = to;
		// What was made of the answers before is out of date.
		link = null;
		tooLong = false;
	}
</script>

<div class="page" bind:this={root}>
	{#if problem}
		<h1>{U.title}</h1>
		<p data-testid="update-problem">{U.problem[problem]}</p>
	{:else if ask}
		<div class="intro">
			<p class="plan">{ask.planName}</p>
			<h1>{U.heading(ask.personName)}</h1>
			<p>{U.asOf(longDay(ask.day))}. {U.kept}</p>
		</div>

		{#if now.length > 0}
			<ul class="tasks">
				{#each now as t (t.ref)}
					<li><TaskCard {ask} task={t} {form} {tried} onchange={change} /></li>
				{/each}
			</ul>
		{/if}

		{#if soon.length > 0}
			<section aria-labelledby="soon">
				<h2 id="soon">{U.upcoming}</h2>
				<p>{U.upcomingHint}</p>
				<ul class="tasks">
					{#each soon as t (t.ref)}
						<li><TaskCard {ask} task={t} {form} {tried} onchange={change} /></li>
					{/each}
				</ul>
			</section>
		{/if}

		<div class="field">
			<label for="anything">{U.anything}</label>
			<textarea
				id="anything"
				rows="3"
				maxlength="1000"
				aria-describedby="anything-hint"
				value={form.note}
				oninput={(e) => change({ ...form, note: e.currentTarget.value })}></textarea>
			<p id="anything-hint">{U.anythingHint}</p>
		</div>

		{#if link}<SendBack {ask} {link} />{/if}

		<div class="bar">
			<span role="status" class:wrong={tooLong}
				>{tooLong ? U.unsendable : U.count(count, ask.tasks.length)}</span
			>
			<button type="button" class="primary" disabled={empty} onclick={() => void send()}>
				{U.send}
			</button>
		</div>
	{/if}
</div>

<style>
	.page {
		display: grid;
		gap: var(--space-6);
		padding-block-end: var(--space-6);
	}
	h1,
	h2,
	p {
		margin: 0;
	}
	h1 {
		font-family: var(--font-display);
		font-size: clamp(1.75rem, 7vw, 2.25rem);
		font-weight: 400;
		line-height: 1.15;
	}
	h2 {
		font-size: var(--text-lg);
	}
	p {
		color: var(--color-text-muted);
	}
	.intro {
		display: grid;
		gap: var(--space-2);
	}
	.plan {
		color: var(--color-text);
		font-weight: 600;
	}
	section {
		display: grid;
		gap: var(--space-3);
	}
	.tasks {
		display: grid;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.field {
		display: grid;
		gap: var(--space-2);
	}
	label {
		font-weight: 600;
	}
	.field p {
		font-size: var(--text-sm);
	}
	.wrong {
		color: var(--color-ruby-ink);
	}
	textarea {
		inline-size: 100%;
		padding: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		resize: vertical;
	}
	.bar {
		position: sticky;
		inset-block-end: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-4);
		margin-inline: calc(-1 * var(--gutter));
		padding: var(--space-3) var(--gutter) max(var(--space-3), env(safe-area-inset-bottom));
		border-block-start: 1px solid var(--color-border);
		background: var(--color-bg);
	}
	.primary {
		min-block-size: var(--size-tap);
		padding-inline: var(--space-6);
		border: 0;
		border-radius: var(--radius-md);
		background: var(--color-accent);
		color: var(--color-accent-text);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.primary:hover:not(:disabled) {
		background: var(--color-accent-hover);
	}
	.primary:disabled {
		opacity: 0.55;
		cursor: default;
	}
</style>
