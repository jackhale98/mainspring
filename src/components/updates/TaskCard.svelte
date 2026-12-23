<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One task on the update page. Closed, it says what the plan says and takes the usual answer with one
	press: "As planned" gives the progress TaskJuggler expects on the status date. "Something else"
	opens the questions in place, filled in with the plan's values.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { updatePageStrings as U } from '../../lib/strings-update-page';
	import {
		blank,
		changed,
		formOf,
		isUpcoming,
		problemsOf,
		type Form,
		type TaskForm,
	} from '../../lib/updates/form';
	import type { Ask, AskTask } from '../../lib/updates/types';
	import { shortDay, span } from './days';
	import TaskQuestions from './TaskQuestions.svelte';

	interface Props {
		ask: Ask;
		task: AskTask;
		form: Form;
		tried: boolean;
		onchange: (f: Form) => void;
	}
	let { ask, task, form, tried, onchange }: Props = $props();

	const uid = $props.id();
	const f = $derived(formOf(form, task));
	const soon = $derived(isUpcoming(ask, task) && !f.answered);
	const late = $derived(task.end < ask.day && f.progress < 100);
	/** What one press says: the progress expected by now. A milestone is reached or it is not. */
	const usual = $derived(task.milestone ? 100 : task.expected);
	/** Who is ahead of the plan does not go back to it with one press. */
	const ahead = $derived(!task.milestone && (task.complete ?? 0) > (usual ?? 0));
	const other = $derived(usual === null || ahead ? U.answer : U.other);
	/** A button's name says which task it is about. */
	const named = (what: string) => `${what}, ${task.name}`;
	let opened = $state(false);
	/** An answer that cannot be sent as it is shows its questions, whatever was closed. */
	const open = $derived(opened || (tried && f.answered && problemsOf(ask, task, f).length > 0));
	let card: HTMLElement | undefined = $state();

	const set = (to: Partial<TaskForm>): void => onchange(changed(form, task, to));
	async function show(): Promise<void> {
		if (!f.answered) set({});
		opened = true;
		await tick();
		card?.querySelector<HTMLElement>('input')?.focus();
	}
	async function shut(clear: boolean): Promise<void> {
		opened = false;
		if (clear) onchange({ ...form, tasks: { ...form.tasks, [task.ref]: blank(task) } });
		await tick();
		card?.querySelector<HTMLElement>('button')?.focus();
	}
	async function quick(progress: number): Promise<void> {
		set({ progress, status: 'on-track' });
		await tick();
		card?.querySelector<HTMLElement>('button')?.focus();
	}
</script>

<article class="card" class:answered={f.answered} aria-labelledby="{uid}-name" bind:this={card}>
	<div class="head">
		<h3 id="{uid}-name">{task.name}</h3>
		<p>
			{span(task.start, task.end)}{#if task.group}, {U.group(
					task.group,
				)}{/if}{#if task.complete !== null}, {U.recorded(task.complete)}{/if}
			{#if late}<span class="late">{U.ends(shortDay(task.end))}</span>{/if}
		</p>
	</div>

	{#if open}
		<TaskQuestions {ask} {task} {f} {tried} onchange={set} />
		<div class="acts">
			<button type="button" class="act" onclick={() => void shut(false)}>{U.close}</button>
			<button type="button" class="link" onclick={() => void shut(true)}>{U.clear}</button>
		</div>
	{:else if f.answered}
		<div class="acts said">
			<p class="answer">
				<strong>{U.percent(f.progress)}</strong>
				<span class="state {f.status}">{U.statusOf[f.status]}</span>
			</p>
			<button type="button" class="act" aria-label={named(U.change)} onclick={() => void show()}>
				{U.change}
			</button>
		</div>
		{#if f.note.trim()}<p class="noted">{f.note}</p>{/if}
	{:else if soon}
		<div class="acts">
			<button type="button" class="link" aria-label={named(U.started)} onclick={() => void show()}>
				{U.started}
			</button>
		</div>
	{:else}
		<div class="acts">
			{#if usual !== null && !ahead}
				{@const say = usual >= 100 ? U.done : U.asPlanned(usual)}
				<button type="button" class="act" aria-label={named(say)} onclick={() => void quick(usual)}>
					{say}
				</button>
			{/if}
			<button type="button" class="act" aria-label={named(other)} onclick={() => void show()}>
				{other}
			</button>
		</div>
	{/if}
</article>

<style>
	.card {
		display: grid;
		gap: var(--space-4);
		padding: var(--space-4);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
		background: var(--color-surface);
	}
	h3,
	p {
		margin: 0;
	}
	h3 {
		font-size: var(--text-lg);
		line-height: 1.3;
		overflow-wrap: anywhere;
	}
	p {
		color: var(--color-text-muted);
		font-size: var(--text-sm);
	}
	.head {
		display: grid;
		gap: var(--space-1);
	}
	.late {
		margin-inline-start: var(--space-2);
		color: var(--color-ruby-ink);
		font-weight: 600;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}
	.said {
		justify-content: space-between;
	}
	.answer {
		display: flex;
		align-items: baseline;
		gap: var(--space-3);
		font-size: var(--text-md);
	}
	.answer strong {
		color: var(--color-text);
	}
	.state::before {
		content: '';
		display: inline-block;
		inline-size: 0.6em;
		block-size: 0.6em;
		margin-inline-end: 0.4em;
		border-radius: 50%;
		background: var(--color-status-ok);
	}
	.state.at-risk::before {
		border-radius: 1px;
		background: var(--color-brass);
	}
	.state.need-help::before {
		border-radius: 1px;
		background: var(--color-ruby);
		rotate: 45deg;
	}
	.noted {
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	button {
		min-block-size: var(--size-tap);
		font: inherit;
		cursor: pointer;
	}
	.act {
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
	}
	.act:hover {
		background: var(--color-row-hover);
	}
	.link {
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font-weight: 600;
	}
</style>
