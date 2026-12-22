<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	One issue (phase-5.md section 6): a line in the list, a card on the board (WorkCard). Opened, it shows its
	text, what can be done with it, and who has it. Its text is shown as it is written, never as
	HTML. A text can be added where there is none; changing one is GitHub's, where its history is.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { Issue } from '../../lib/issues/types';
	import type { AppState } from '../../lib/state/app.svelte';
	import { issueStrings as S } from '../../lib/strings-issues';
	import type { TaskId } from '../../lib/tjp/index';
	import Icon from '../Icon.svelte';
	import Select from '../ui/Select.svelte';
	import type { AddForms } from './add-form.svelte';
	import Avatar from './Avatar.svelte';
	import IssueField from './IssueField.svelte';
	import IssuePlan from './IssuePlan.svelte';
	import type { IssuesState } from './issues-state.svelte';
	import MoveButtons from './MoveButtons.svelte';
	import type { CardHandle } from './types';
	import WorkCard from './WorkCard.svelte';
	import type { WorkPerson } from './work-state.svelte';

	interface Props extends CardHandle {
		app: AppState;
		s: IssuesState;
		issue: Issue;
		/** The plan's preference key, and its tasks that are linked to the issue. */
		plan: string;
		tasks: readonly TaskId[];
		/** The "Add to plan" forms that are open. */
		forms: AddForms;
		ondetails: (() => void) | undefined;
		day: (iso: string) => string;
		/** The id of the text that says why nothing can be changed now. */
		blocked: string | undefined;
	}
	let { app, s, issue, plan, tasks, forms, ondetails, day, blocked, ...handle }: Props = $props();
	const uid = $props.id();
	const id = $derived(s.idOf(issue));
	const logins = $derived(issue.assignees.map((p) => p.login));
	const free = $derived(
		s.choices.filter((l) => !logins.some((h) => h.toLowerCase() === l.toLowerCase())),
	);
	const personOf = (login: string): WorkPerson => ({
		id: login,
		name: login.replace(/[-_]+/g, ' '),
		index: Math.max(0, s.choices.indexOf(login)),
	});
	/** The field that is open in place of its button. */
	let editing = $state<'title' | 'text' | null>(null);

	let links: HTMLElement | undefined = $state();
	async function close(): Promise<void> {
		const was = editing;
		editing = null;
		await tick();
		const own = links?.querySelector<HTMLElement>(`[data-edit="${was}"]`);
		(own ?? links?.querySelector<HTMLElement>('button, a'))?.focus({ preventScroll: true });
	}
</script>

<WorkCard
	{...handle}
	{id}
	key="issue:{id}"
	column={issue.status}
	name={issue.title}
	open={s.open === id}
	movable={!blocked}
	label={S.actionsFor(issue.title)}
	onpress={() => s.press(id)}
>
	{#snippet meta()}
		<span>{S.number(issue.ref.number)}</span>
		{#if tasks.length > 0}<span class="linked">{S.plan.linked}</span>{/if}
		{#if logins.length > 0}
			<span class="who">
				{#each logins.slice(0, 3) as l (l)}<Avatar person={personOf(l)} />{/each}
				{#if logins.length > 3}<span aria-hidden="true">+{logins.length - 3}</span>{/if}
				<span class="sr-only">{logins.join(', ')}</span>
			</span>
		{/if}
	{/snippet}
	{#snippet more()}
		<p class="facts">{S.updated(day(issue.updatedAt))}</p>
		{#if issue.body.trim() !== ''}<p class="text">{issue.body.trim()}</p>{/if}
		<MoveButtons column={issue.status} {blocked} onmove={(to) => void s.move(issue, to)} />
		<IssuePlan {app} {issue} {plan} {tasks} {forms} {ondetails} />
		<div class="people">
			<h3 id="{uid}-who">{S.assigned}</h3>
			{#if logins.length > 0}
				<ul aria-labelledby="{uid}-who">
					{#each logins as l (l)}
						<li>
							<Avatar person={personOf(l)} /><span class="login">{l === s.me ? S.me(l) : l}</span>
							<button
								type="button"
								class="x"
								aria-label={S.remove(l)}
								title={S.remove(l)}
								aria-disabled={blocked ? 'true' : undefined}
								onclick={() => !blocked && void s.update(issue, { unassign: [l] })}
								><Icon name="close" size={16} /></button
							>
						</li>
					{/each}
				</ul>
			{:else}<p class="facts">{S.nobodyYet}</p>{/if}
			{#if free.length > 0 && !blocked}
				<Select
					size="sm"
					value=""
					aria-label={S.addPerson}
					options={[
						{ value: '', label: S.addPerson },
						...free.map((l) => ({ value: l, label: l === s.me ? S.me(l) : l })),
					]}
					onchange={(l, el) => {
						el.value = '';
						return l === '' ? false : s.update(issue, { assign: [l] });
					}}
				/>
			{/if}
		</div>
		{#if editing !== null}
			{@const field = editing}
			{#key field}
				<IssueField
					{field}
					value={field === 'title' ? issue.title : ''}
					{blocked}
					save={(t) => s.update(issue, field === 'title' ? { title: t } : { body: t })}
					close={() => void close()}
				/>
			{/key}
		{/if}
		<div class="links" bind:this={links}>
			{#if !blocked}
				<button type="button" data-edit="title" onclick={() => (editing = 'title')}
					>{S.rename}</button
				>
				{#if issue.body.trim() === ''}
					<button type="button" data-edit="text" onclick={() => (editing = 'text')}
						>{S.addText}</button
					>
				{/if}
			{/if}
			<a href={issue.url} target="_blank" rel="noopener noreferrer">{S.onGitHub}</a>
		</div>
	{/snippet}
</WorkCard>

<style>
	p,
	h3 {
		margin: 0;
		font-size: var(--text-sm);
	}
	h3 {
		font-weight: 600;
	}
	.facts {
		color: var(--color-text-muted);
	}
	.text {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 10;
		line-clamp: 10;
		line-height: var(--leading);
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.linked {
		color: var(--color-accent);
		font-weight: 600;
	}
	.who {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		margin-inline-start: auto;
	}
	.people {
		display: grid;
		gap: var(--space-2);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: var(--size-control);
		font-size: var(--text-sm);
	}
	.login {
		flex: 1 1 0;
		min-inline-size: 0;
		overflow-wrap: anywhere;
	}
	.x {
		display: grid;
		place-items: center;
		inline-size: var(--size-control);
		block-size: var(--size-control);
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.x:hover {
		background: var(--color-row-hover);
	}
	.links {
		display: flex;
		flex-wrap: wrap;
		column-gap: var(--space-4);
	}
	.links :is(button, a) {
		display: inline-flex;
		align-items: center;
		min-block-size: var(--size-control);
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
	}
	:is(button, a):focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-sm);
	}
	button[aria-disabled='true'] {
		opacity: 0.55;
		cursor: not-allowed;
	}
	@media (pointer: coarse) {
		li,
		.links :is(button, a) {
			min-block-size: var(--size-tap);
		}
		.x {
			inline-size: var(--size-tap);
			block-size: var(--size-tap);
		}
	}
</style>
