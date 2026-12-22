<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The text changes of some files (phase-4.md 44, "Text changes"): each file with how many lines were
	added and removed, then the changed lines with a few around them (lib/sync/text-diff.ts). Long
	lines wrap, so nothing scrolls sideways on a phone; a long change shows its first lines and offers
	the rest. Removed and added are said by a sign and for a screen reader, not by colour alone. A lazy
	chunk, fetched when the changes are first shown.
-->
<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import { diffStrings as D } from '../../lib/strings-diff';
	import { fileDiff, type DiffRow } from '../../lib/sync/text-diff';

	interface Props {
		/** The text before and after of each file; null where the file is not there. */
		files: ReadonlyMap<string, readonly [before: string | null, after: string | null]>;
	}
	let { files }: Props = $props();

	/** Lines shown of one file before "Show … more lines". */
	const LIMIT = 200;
	const whole = new SvelteSet<string>();
	const SIGN = { same: ' ', add: '+', del: '−' } as const;

	/** The hunks cut to the first `LIMIT` lines, and how many are left out. */
	function cut(path: string, hunks: readonly (readonly DiffRow[])[]) {
		const total = hunks.reduce((n, h) => n + h.length, 0);
		if (whole.has(path) || total <= LIMIT) return { hunks, more: 0 };
		const out: (readonly DiffRow[])[] = [];
		let left = LIMIT;
		for (const h of hunks) {
			if (left <= 0) break;
			out.push(h.slice(0, left));
			left -= h.length;
		}
		return { hunks: out, more: total - LIMIT };
	}
	const shown = $derived(
		[...files].map(([path, [before, after]]) => {
			const d = fileDiff(before, after);
			return { path, isNew: before === null, gone: after === null, ...d, ...cut(path, d.hunks) };
		}),
	);
</script>

<div class="diff" data-testid="text-diff">
	{#each shown as f (f.path)}
		<section aria-label={f.path}>
			<p class="file">
				<span class="path">{f.path}</span>
				{#if f.isNew}<span class="tag">{D.newFile}</span>{/if}
				{#if f.gone}<span class="tag">{D.removedFile}</span>{/if}
				<span class="count">
					{#if f.added > 0}<span class="plus" aria-hidden="true">+{f.added}</span><span
							class="sr-only">{D.added(f.added)}</span
						>{/if}
					{#if f.removed > 0}<span class="minus" aria-hidden="true">−{f.removed}</span><span
							class="sr-only">{D.removed(f.removed)}</span
						>{/if}
				</span>
			</p>
			<div class="lines">
				{#each f.hunks as h, n (n)}
					{#if n > 0}<div class="gap" aria-hidden="true">⋯</div>{/if}
					{#each h as r (`${r.kind}${r.old ?? r.now}`)}
						<div class="line {r.kind}">
							<span class="no" aria-hidden="true">{r.now ?? r.old}</span>
							<span class="sign" aria-hidden="true">{SIGN[r.kind]}</span>
							<span class="text"
								>{#if r.kind !== 'same'}<span class="sr-only">{D.row[r.kind]}</span
									>{/if}{#if r.mark}{r.text.slice(0, r.mark[0])}<mark
										>{r.text.slice(...r.mark)}</mark
									>{r.text.slice(r.mark[1])}{:else}{r.text}{/if}{#if r.noEnd}<em>&nbsp;{D.noEnd}</em
									>{/if}</span
							>
						</div>
					{/each}
				{/each}
			</div>
			{#if f.more > 0}
				<button type="button" onclick={() => whole.add(f.path)}>{D.more(f.more)}</button>
			{/if}
		</section>
	{/each}
</div>

<style>
	.diff {
		display: grid;
		gap: var(--space-4);
	}
	section {
		display: grid;
		gap: var(--space-2);
		min-inline-size: 0;
	}
	.file {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-2);
		align-items: baseline;
		margin: 0;
	}
	.path {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.tag,
	em {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
	}
	.count {
		display: inline-flex;
		gap: var(--space-2);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.minus {
		color: var(--color-ruby-ink);
	}
	.lines {
		overflow: hidden;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		line-height: 1.6;
	}
	.line {
		display: grid;
		grid-template-columns: 2.5rem 1rem minmax(0, 1fr);
		padding-inline-end: var(--space-2);
	}
	.no {
		padding-inline-end: var(--space-2);
		color: var(--color-text-muted);
		text-align: end;
		user-select: none;
	}
	.sign {
		user-select: none;
	}
	.text {
		tab-size: 2;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.add {
		--strong: color-mix(in srgb, var(--color-status-ok) 34%, var(--color-surface));
		background: color-mix(in srgb, var(--color-status-ok) 13%, var(--color-surface));
	}
	.del {
		--strong: color-mix(in srgb, var(--color-ruby) 28%, var(--color-surface));
		background: var(--color-ruby-wash);
	}
	.add .no,
	.del .no {
		color: var(--color-text);
	}
	mark {
		border-radius: 2px;
		background: var(--strong);
		color: inherit;
	}
	.gap {
		padding-inline-start: var(--space-3);
		border-block: 1px solid var(--color-border);
		background: var(--color-surface-sunken);
		color: var(--color-text-muted);
	}
	button {
		justify-self: start;
		min-block-size: var(--size-control);
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-accent);
		font: inherit;
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	button:focus-visible {
		outline: 3px solid var(--color-focus);
		outline-offset: 2px;
	}
	@media (pointer: coarse) {
		button {
			min-block-size: var(--size-tap);
		}
	}
	.sr-only {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
