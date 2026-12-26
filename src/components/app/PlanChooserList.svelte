<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The plan chooser's list (phase-4.md 11.1; T15), the same in the popover and in the phone's sheet:
	"New plan…", "Your plans" (kept in this browser, most recently changed first, each with where it
	lives), the Open and save group (Open folder…, Open files…, Import folder…, Save to folder…, Export plan
	files: the buttons this browser can do, `fileActions`) and the Samples.

	Every row is a real button. The file buttons call `onfile` straight from their click handler,
	with nothing awaited first, so that the picker or the hidden input is opened by the tap itself
	(`runFileAction`, plan-chooser.ts). The arrow keys, Home and End move between the buttons (and
	wrap), Tab goes through them too; Escape and the focus on closing are the popover's and the
	sheet's. The plan that is open has `aria-current` and a check.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { AppState } from '../../lib/state/app.svelte';
	import { planKey } from '../../lib/state/app-storage';
	import { Online } from '../../lib/state/online.svelte';
	import { fileActions, type Capabilities, type FileAction } from '../../lib/state/plan-chooser';
	import { strings } from '../../lib/strings';
	import { chooserStrings as C } from '../../lib/strings-chooser';
	import type { Location } from '../../lib/storage/types';
	import { locationOf } from '../../lib/sync/shown';
	import Icon from '../Icon.svelte';

	interface Props {
		app: AppState;
		/** What this browser can do; the open plan decides which of the file buttons are listed. */
		caps: Capabilities;
		/** Whether Export reaches the share sheet (a finger is the pointer). */
		share?: boolean;
		onplan: (key: string) => void;
		onnew: () => void;
		onfile: (action: FileAction) => void;
		/** Opens the Costs view; given only where this list is the way there (a phone with costs on). */
		oncosts?: (() => void) | undefined;
		/** Opens the Reports view; given on a phone, which has no tab for it. */
		onreports?: (() => void) | undefined;
	}
	let { app, caps, share = false, onplan, onnew, onfile, oncosts, onreports }: Props = $props();
	/** Open folder, Save to… and Export need a lazy part loaded, so that their tap reaches the picker. */
	const needsFiles = (a: FileAction): boolean =>
		a === 'open-folder' || a === 'save-to' || a === 'export';
	const waiting = $derived(app.filesLoad !== 'ready');
	/** GitHub needs a connection: its two rows say so while the device is offline (T11, T15). */
	const online = new Online();
	onMount(() => () => online.dispose());
	const isGitHub = (a: FileAction): boolean => a === 'open-github' || a === 'save-to-github';
	const actions = $derived(
		fileActions(caps, { location: locationOf(app), readOnly: app.readOnly }),
	);

	const where = (l: Location): string =>
		l.kind === 'folder'
			? C.where.folder(l.name)
			: l.kind === 'github'
				? C.where.github(l.owner, l.repo, l.branch)
				: C.where.browser;
	const kept = $derived(
		app.keeping.plans.map((p) => ({
			key: planKey(p.id),
			label: 'newPlan' in p.from ? strings.newPlan.listed(p.name) : p.name,
			where: where(p.location),
		})),
	);
	/** The open plan's row takes the focus when the chooser opens (the native `autofocus`). */
	const focusKey = $derived(app.planKey);
	/** The open plan when it is neither kept here nor a sample: it gets its own row. */
	const own = $derived(
		app.planKey !== '' &&
			!app.samples.some((s) => s.id === app.planKey) &&
			!kept.some((p) => p.key === app.planKey),
	);

	let root: HTMLDivElement | undefined = $state();
	function onkeydown(e: KeyboardEvent): void {
		const all = root ? [...root.querySelectorAll<HTMLButtonElement>('button')] : [];
		const at = all.indexOf(document.activeElement as HTMLButtonElement);
		let next: number | null = null;
		if (e.key === 'ArrowDown') next = (at + 1) % all.length;
		else if (e.key === 'ArrowUp') next = (at - 1 + all.length) % all.length;
		else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = all.length - 1;
		if (next === null) return;
		e.preventDefault();
		all[next]?.focus();
	}
</script>

{#snippet plan(key: string, label: string, sub: string, current: boolean)}
	<!-- svelte-ignore a11y_autofocus -->
	<button
		type="button"
		class="row"
		data-plan={key}
		aria-current={current ? 'true' : undefined}
		autofocus={key === focusKey}
		onclick={() => onplan(key)}
	>
		<span class="text">
			<span class="name">{label}</span>
			{#if sub !== ''}<span class="sub">{sub}</span>{/if}
		</span>
		{#if current}<Icon name="check" size={16} /><span class="sr-only">{C.open}</span>{/if}
	</button>
{/snippet}

<!-- The arrows move between the buttons: the keys belong to the list, which is not itself a control. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="chooser" data-testid="plan-chooser-body" bind:this={root} {onkeydown}>
	{#if oncosts}
		<button type="button" class="row new" data-action="costs" onclick={oncosts}>
			<Icon name="costs" size={16} /><span class="name">{C.costs}</span>
		</button>
	{/if}
	{#if onreports}
		<button type="button" class="row new" data-action="reports" onclick={onreports}>
			<Icon name="file" size={16} /><span class="name">{C.reports}</span>
		</button>
	{/if}

	<button type="button" class="row new" data-action="new-plan" onclick={onnew}>
		<Icon name="plus" size={16} /><span class="name">{C.newPlan}</span>
	</button>

	{#if own || kept.length > 0}
		<section aria-labelledby="chooser-yours">
			<h3 id="chooser-yours">{C.yourPlans}</h3>
			<ul>
				{#if own}
					<li>{@render plan(app.planKey, app.planLabel, C.where.browser, true)}</li>
				{/if}
				{#each kept as p (p.key)}
					<li>{@render plan(p.key, p.label, p.where, p.key === app.planKey)}</li>
				{/each}
			</ul>
		</section>
	{/if}

	<section aria-labelledby="chooser-files">
		<h3 id="chooser-files">{C.files}</h3>
		<ul>
			{#each actions as a (a)}
				{@const blocked = waiting && needsFiles(a)}
				{@const offline = isGitHub(a) && !online.value}
				<li>
					<button
						type="button"
						class="row"
						class:blocked
						data-action={a}
						data-offline={offline ? 'true' : undefined}
						aria-disabled={blocked ? 'true' : undefined}
						onclick={() => (blocked ? void app.warmFiles() : onfile(a))}
					>
						<span class="text">
							<span class="name">{C.actions[a].label}</span>
							<span class="sub"
								>{blocked
									? app.filesLoad === 'failed'
										? C.prepareFailed
										: C.preparing
									: offline
										? C.githubOffline
										: a === 'export' && share
											? C.exportShare
											: C.actions[a].hint}</span
							>
						</span>
					</button>
				</li>
			{/each}
		</ul>
	</section>

	<section aria-labelledby="chooser-samples">
		<h3 id="chooser-samples">{C.samples}</h3>
		<ul>
			{#each app.samples as s (s.id)}
				<li>{@render plan(s.id, s.label, '', s.id === app.planKey)}</li>
			{/each}
		</ul>
	</section>
</div>

<style>
	.chooser {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	section {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	h3 {
		margin: 0;
		padding-inline: var(--space-2);
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	ul {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		inline-size: 100%;
		min-block-size: 40px;
		padding: var(--space-2);
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-text);
		font: inherit;
		font-size: var(--text-sm);
		text-align: start;
		cursor: pointer;
	}
	.row:hover {
		background: var(--color-row-hover);
	}
	.row:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: -2px;
	}
	/* Waiting for the part behind it: reachable (the hint says why), not pressable yet. */
	.row.blocked {
		opacity: 0.65;
		cursor: progress;
	}
	.row[aria-current='true'] {
		font-weight: 600;
	}
	.row :global(.icon) {
		flex: none;
		color: var(--color-text-muted);
	}
	.new {
		justify-content: flex-start;
		font-weight: 600;
		border: 1px solid var(--color-border-strong);
	}
	.text {
		display: flex;
		flex-direction: column;
		min-inline-size: 0;
	}
	.name {
		overflow-wrap: anywhere;
	}
	.sub {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		font-weight: 400;
		line-height: var(--leading);
	}
	@media (pointer: coarse) {
		.row {
			min-block-size: var(--size-tap);
		}
	}
</style>
