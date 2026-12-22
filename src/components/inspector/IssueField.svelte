<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The issue a task is linked to (phase-5.md, release 3): its address, with the way to it. A task that is in
	the plan already is linked by typing the issue's number or pasting its address; an empty field removes
	the link. Only the plan's text changes, never the issue.
-->
<script lang="ts">
	import type { TaskDetails } from '../../lib/inspector/task';
	import { asIssue, ISSUE, issueOf } from '../../lib/issues/links';
	import { issueUrl, sameRepo } from '../../lib/issues/url';
	import { detailStrings as D } from '../../lib/strings-details';
	import CommitInput from './CommitInput.svelte';
	import { getInspector } from './context';
	import Field from './Field.svelte';

	let { d }: { d: TaskDetails } = $props();
	const { app, actions } = getInspector();

	const link = $derived(app.index ? issueOf(app.index, d.id) : null);
	const repo = $derived.by(() => {
		const at = app.planLocation;
		return at?.kind === 'github' ? `${at.owner}/${at.repo}` : null;
	});
	const ours = $derived(link !== null && repo !== null && sameRepo(link.repo, repo));
	const value = $derived(link === null ? '' : ours ? `#${link.number}` : link.url);
	let problem = $state(false);

	async function commit(typed: string): Promise<boolean> {
		const text = typed.trim();
		const at = text === '' ? null : asIssue(text, repo);
		problem = text !== '' && at === null;
		if (problem || (at === null && link === null)) return false;
		const o = await actions.edit({
			intent: {
				type: 'setCustomAttr',
				kind: 'task',
				id: d.id,
				attr: link?.attr ?? ISSUE.id,
				value: at && {
					type: 'reference',
					url: issueUrl(at.repo, at.number),
					label: `#${at.number}`,
				},
				...(link === null ? { declare: ISSUE } : {}),
			},
			label: {
				text: at ? D.issueLinked(d.name, at.number) : D.issueRemoved(d.name),
				approx: false,
			},
		});
		return o.status === 'applied';
	}
</script>

<Field label={D.label.issue} hint={problem ? D.issueInvalid : repo === null ? null : D.issueHint}>
	{#snippet children({ id, disabled, describedby })}
		<CommitInput {id} {value} {disabled} {describedby} oncommit={commit} />
	{/snippet}
</Field>
{#if link}
	<a href={link.url} target="_blank" rel="noopener noreferrer">{D.issueOpen(link.number)}</a>
{/if}

<style>
	a {
		display: inline-flex;
		align-items: center;
		justify-self: start;
		min-block-size: var(--size-control);
		color: var(--color-accent);
		font-size: var(--text-sm);
		font-weight: 600;
		text-decoration: none;
	}
	a:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
		border-radius: var(--radius-sm);
	}
	@media (pointer: coarse) {
		a {
			min-block-size: var(--size-tap);
		}
	}
</style>
