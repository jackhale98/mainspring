<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The people to ask (ADR-0024 #1, #2): who has work that is late, running or due soon, each with a mail
	draft and their link to copy. A press on a person shows their tasks, to take some out. An answer that
	came as text is pasted here.
-->
<script lang="ts">
	import { shownScenario } from '../../lib/schedule/finish';
	import { resourceOrder } from '../../lib/gantt/resource-order';
	import { placeholdersOf } from '../../lib/resources/placeholders';
	import type { AppState } from '../../lib/state/app.svelte';
	import { updatesStrings as S } from '../../lib/strings-updates';
	import type { Person } from '../../lib/updates/ask';
	import Icon from '../Icon.svelte';
	import Avatar from '../work/Avatar.svelte';
	import { shortDay } from './days';
	import type { AskRow, UpdatesState } from './updates-state.svelte';

	interface Props {
		app: AppState;
		u: UpdatesState;
		read: (text: string) => void;
	}
	let { app, u, read }: Props = $props();
	const uid = $props.id();

	let open = $state<string | null>(null);
	let pasting = $state(false);
	let pasted = $state('');
	let copied = $state<{ readonly id: string; readonly name: string; readonly ok: boolean } | null>(
		null,
	);
	const order = $derived(resourceOrder(app.run?.lastGood?.result ?? null));
	const placeholders = $derived(placeholdersOf(app.index));
	const message = $derived.by(() => {
		if (!app.run?.lastGood) {
			const status = app.run?.status;
			return status === 'errors' || status === 'failed' ? S.noSchedule : S.waiting;
		}
		if (!shownScenario(app.run.lastGood.result)) return S.noSchedule;
		if (!u.source) return S.waiting;
		return u.rows.length === 0 ? S.nobody : null;
	});

	function mail(p: Person, link: string): string {
		const to = u.emailOf(p.id);
		const text = S.body(p.name, u.planName, link).replaceAll('\n', '\r\n');
		return (
			`mailto:${encodeURIComponent(to).replace('%40', '@')}` +
			`?subject=${encodeURIComponent(S.subject(u.planName))}&body=${encodeURIComponent(text)}`
		);
	}
	async function copy(p: Person, link: string): Promise<void> {
		u.asked(p);
		try {
			await navigator.clipboard.writeText(link);
			copied = { id: p.id, name: p.name, ok: true };
		} catch {
			copied = { id: p.id, name: p.name, ok: false };
			open = p.id;
		}
	}
	const tasksOf = ({ person: { tasks } }: AskRow): string =>
		tasks.length > 0 ? S.tasks(tasks.length, tasks.filter((t) => t.late).length) : S.noTasks;
</script>

<div class="ask">
	<p>{S.intro}</p>

	<div class="paste">
		<button
			type="button"
			aria-expanded={pasting}
			aria-controls="{uid}-paste"
			data-testid="updates-paste"
			onclick={() => (pasting = !pasting)}>{S.paste}</button
		>
		{#if pasting}
			<div class="field" id="{uid}-paste">
				<label for="{uid}-text">{S.pasteLabel}</label>
				<!-- svelte-ignore a11y_autofocus -->
				<textarea
					id="{uid}-text"
					rows="3"
					autofocus
					autocomplete="off"
					spellcheck="false"
					aria-describedby="{uid}-hint"
					bind:value={pasted}
					oninput={() => pasted.trim() !== '' && read(pasted)}></textarea>
				<p id="{uid}-hint" class="hint" class:wrong={u.problem !== null} role="status">
					{u.problem ? S.problem[u.problem] : S.pasteHint}
				</p>
			</div>
		{:else if u.problem}
			<p class="wrong" role="alert">{S.problem[u.problem]}</p>
		{/if}
	</div>

	{#if message}
		<p class="message" role="status">{message}</p>
	{:else}
		<ul class="people" data-testid="updates-people">
			{#each u.rows as row (row.person.id)}
				{@const p = row.person}
				{@const made = u.links.get(p.id)}
				<li data-person={p.id}>
					<div class="row">
						<button
							type="button"
							class="who"
							aria-expanded={open === p.id}
							disabled={p.tasks.length === 0}
							onclick={() => (open = open === p.id ? null : p.id)}
						>
							<Avatar
								person={{ ...p, index: order.get(p.id) ?? 0, placeholder: placeholders.has(p.id) }}
							/>
							<span class="name"
								><strong>{p.name}</strong>
								<span class="tasks"
									>{tasksOf(row)}{#if p.tasks.length > 0}<Icon
											name="chevronDown"
											size={14}
										/>{/if}</span
								>
								{#if row.asked}<span
										>{row.asked.answered ? S.answered : S.asked(shortDay(row.asked.day))}</span
									>{/if}</span
							>
						</button>
						{#if made}
							<div class="ways">
								<!-- The mail program sends it: the app only writes the draft. -->
								<a
									class="way"
									href={mail(p, made.link)}
									aria-label={S.emailFor(p.name)}
									onclick={() => u.asked(p)}>{S.email}</a
								>
								<button
									type="button"
									class="way"
									aria-label={S.copyFor(p.name)}
									onclick={() => void copy(p, made.link)}>{S.copy}</button
								>
							</div>
						{/if}
					</div>
					{#if copied?.id === p.id}
						<p class="said" role="status">{copied.ok ? S.copied(p.name) : S.copyFailed}</p>
						{#if !copied.ok && made}
							<input
								class="link"
								readonly
								aria-label={S.linkText(p.name)}
								value={made.link}
								onfocus={(e) => e.currentTarget.select()}
							/>
						{/if}
					{/if}
					{#if open === p.id}
						<fieldset>
							<legend>{S.choose(p.name)}</legend>
							{#each p.tasks as t (t.ref)}
								<label>
									<input
										type="checkbox"
										checked={u.isIn(p, t)}
										onchange={(e) => u.setIn(p, t, e.currentTarget.checked)}
									/>
									<span
										>{t.name}{#if t.group}<span class="group">{t.group}</span>{/if}</span
									>
								</label>
							{/each}
						</fieldset>
					{/if}
					{#if made && made.left.length > 0}
						<p class="said">{S.left(made.left.map((t) => t.name))}</p>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	<div class="field">
		<label for="{uid}-to">{S.replyTo}</label>
		<input
			id="{uid}-to"
			type="email"
			autocomplete="email"
			maxlength="200"
			value={u.replyTo}
			aria-describedby="{uid}-to-hint"
			onchange={(e) => u.setReplyTo(e.currentTarget.value)}
		/>
		<p class="hint" id="{uid}-to-hint">{S.replyToHint}</p>
	</div>
	<p class="hint">{S.who}</p>
</div>

<style>
	.ask {
		display: grid;
		gap: var(--space-4);
	}
	p {
		margin: 0;
		line-height: var(--leading);
	}
	.hint,
	.said,
	.message {
		color: var(--color-text-muted);
	}
	.hint {
		font-size: var(--text-xs);
	}
	.wrong {
		color: var(--color-ruby-ink);
	}
	.message {
		padding-block: var(--space-6);
		text-align: center;
	}
	.paste,
	.field {
		display: grid;
		gap: var(--space-2);
	}
	.paste > button {
		justify-self: start;
	}
	.field > label {
		font-weight: 600;
	}
	button,
	.way {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-block-size: var(--size-control);
		padding-inline: var(--space-4);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		font-weight: 600;
		text-align: center;
		text-decoration: none;
		cursor: pointer;
	}
	button:hover:not(:disabled),
	.way:hover {
		background: var(--color-row-hover);
	}
	.people {
		margin: 0;
		padding: 0;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-panel);
		list-style: none;
	}
	li {
		display: grid;
		gap: var(--space-2);
		padding: var(--space-3) var(--space-4);
	}
	li + li {
		border-block-start: 1px solid var(--color-border);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
	}
	.who {
		flex: 1 1 7.5rem;
		justify-content: flex-start;
		gap: var(--space-3);
		min-inline-size: 0;
		margin-inline-start: calc(var(--space-2) * -1);
		padding-inline: var(--space-2);
		border: 0;
		font-weight: 400;
		text-align: start;
	}
	.who:disabled {
		cursor: default;
	}
	.name {
		display: grid;
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.name span,
	.group {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.tasks {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	.who[aria-expanded='true'] .tasks :global(svg) {
		rotate: 180deg;
	}
	.ways {
		display: flex;
		gap: var(--space-2);
	}
	.way {
		padding-inline: var(--space-3);
	}
	fieldset {
		display: grid;
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0;
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	fieldset label {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-block-size: var(--size-control);
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.group {
		display: block;
	}
	fieldset input {
		flex: none;
		inline-size: 1.125rem;
		block-size: 1.125rem;
		margin: 0;
		accent-color: var(--color-accent);
	}
	textarea,
	.link,
	input[type='email'] {
		box-sizing: border-box;
		inline-size: 100%;
		min-block-size: var(--size-control);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg);
		color: var(--color-text);
		font: inherit;
	}
	input[type='email'] {
		max-inline-size: 24rem;
	}
	:is(button, a, input, textarea):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	/* With a mouse: a person is one line. */
	@media (min-width: 1024px) and (pointer: fine) {
		.ask {
			gap: var(--space-3);
		}
		li {
			padding-block: var(--space-1);
			padding-inline-end: var(--space-2);
		}
		.name {
			display: flex;
			flex-wrap: wrap;
			align-items: baseline;
			column-gap: var(--space-2);
		}
		.ways {
			gap: 0;
		}
		.ask > .field:has(input) {
			grid-template-columns: auto minmax(0, 1fr);
			align-items: center;
			column-gap: var(--space-3);
		}
		.ask > .field > .hint {
			grid-column: 2;
		}
		.way {
			min-block-size: 1.875rem;
			border-color: transparent;
			background: none;
			color: var(--color-accent);
		}
	}
	@media (pointer: coarse) {
		button,
		.way,
		fieldset label,
		input[type='email'] {
			min-block-size: var(--size-tap);
		}
	}
</style>
