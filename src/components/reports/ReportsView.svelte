<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The Reports view (ADR-0031; release 12): the plan's own TaskJuggler reports and six ready-made ones,
	made by the real TaskJuggler in a worker of its own (state/reports.svelte.ts), and the plan's calendar
	file. Beside each other on a desktop and a tablet: the list, and the report with its Print and Download.
	Narrow (a phone, Split) it is one after the other: the list, then the report with a Back.

	A report shows one state of the plan. An edit does not change it; a line above it offers the update.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { ReportFormat } from '../../engine/reports-protocol';
	import { browserEnv, deliverFile } from '../../lib/export/deliver';
	import { exportFileName } from '../../lib/export/file-name';
	import { hasPageOf, reportFile } from '../../lib/reports/file';
	import { screenLook } from '../../lib/reports/look';
	import { screenPage, type PageOptions } from '../../lib/reports/page';
	import { printReport } from '../../lib/reports/print-frame';
	import {
		CALENDAR_FILE,
		PHONE_HIDES,
		readyId,
		readyKindOf,
		readyKinds,
		type ReadyKind,
	} from '../../lib/reports/ready';
	import { shownScenario } from '../../lib/schedule/finish';
	import type { AppState } from '../../lib/state/app.svelte';
	import { reportsFrom } from '../../lib/state/reports-actions';
	import { addReport } from '../../lib/state/reports-add';
	import { openingOf, readyOf, reportsPlan } from '../../lib/state/reports-plan';
	import { reportsSession as session } from '../../lib/state/reports.svelte';
	import { reportsStrings as S } from '../../lib/strings-reports';
	import Icon from '../Icon.svelte';
	import CalendarFile from './CalendarFile.svelte';
	import ReportActions from './ReportActions.svelte';
	import ReportFrame from './ReportFrame.svelte';
	import ReportList from './ReportList.svelte';
	import ReportStatus from './ReportStatus.svelte';

	interface Props {
		app: AppState;
		/** A phone: Back leads out of the view, too. */
		phone: boolean;
	}
	let { app, phone }: Props = $props();
	const uid = $props.id();

	const FIRST = readyId('status');

	const result = $derived(app.run?.lastGood?.result ?? null);
	const scenario = $derived(result ? shownScenario(result) : null);
	const ready = $derived(readyOf(result));
	const opening = $derived(openingOf(app));
	const plan = $derived(reportsPlan(app, ready));
	const errors = $derived(app.run?.status === 'errors' || app.run?.status === 'failed');

	let width = $state(0);
	// The status with its notes needs some 660 pixels: a narrower place shows the list or the report.
	const narrow = $derived(phone || (width > 0 && width < 760));
	const slim = $derived(width > 0 && width < 640);
	const tight = (kind: ReadyKind) =>
		slim ? { notes: 190, hides: PHONE_HIDES[kind] } : narrow ? { notes: 250, hides: [] } : null;

	const chosen = $derived(session.chosen);
	$effect.pre(() => {
		if (session.of !== null && session.of !== opening) untrack(() => session.forget());
	});
	// On screen with a plan that has run: read it, unless what is here is of just this state of it.
	let entered = $state<string | null>(null);
	$effect(() => {
		if (!plan || width === 0) return;
		// With room for both, one of them is always on screen, also when the room came later.
		const none = chosen === null && !narrow;
		if (entered === plan.plan && !none) return;
		untrack(() => {
			if (entered !== plan.plan) session.enter(plan);
			entered = plan.plan;
			if (session.chosen === null && !narrow) session.chosen = FIRST;
			show();
		});
	});
	$effect(() => () => session.leave());
	const stale = $derived(plan !== null && session.key !== null && session.key !== plan.key);
	function update(): void {
		if (!plan) return;
		session.update(plan);
		show();
	}

	const info = $derived(chosen === null ? null : session.info(chosen));
	const nameOf = (id: string): string => {
		const kind = readyKindOf(id);
		if (kind) return S.name[kind];
		const r = session.info(id);
		return r?.title ?? r?.name ?? id;
	};
	const own = $derived(session.reports?.filter((r) => !r.extra) ?? null);
	const kinds = $derived(ready ? readyKinds(ready) : []);
	const hasPage = $derived(info === null || hasPageOf(info));

	/** Makes the page of the report on screen, unless it is there. */
	function show(): void {
		const id = session.chosen;
		if (id === null || id === CALENDAR_FILE || !hasPage) return;
		void session.make(id, ['html']);
	}
	// The plan was read, and the report on screen turns out to have no page, or to be gone from the plan.
	$effect(() => {
		if (!session.reports || chosen === null || chosen === CALENDAR_FILE) return;
		if (info) return;
		untrack(() => {
			session.chosen = narrow ? null : FIRST;
			show();
		});
	});

	const levels = $derived(new Map(result?.journal?.levels.map((l) => [l.id, l.color]) ?? []));
	const opts = $derived<PageOptions>({
		levels,
		reports: new Map(own?.map((r) => [r.name, r.id]) ?? []),
	});
	const html = $derived(chosen === null ? null : (session.file(chosen, 'html')?.text ?? null));
	const page = $derived.by(() => {
		if (html === null) return null;
		return screenPage(html, kind ? { ...opts, look: screenLook(tight(kind)) } : opts);
	});
	const files = $derived.by((): readonly ReportFormat[] => {
		if (chosen === null || chosen === CALENDAR_FILE) return [];
		const rest = info?.formats.filter((f) => f !== 'html') ?? [];
		return hasPage ? ['html', ...rest] : rest;
	});

	/** The ready-made report on screen. */
	const kind = $derived(chosen === null ? null : readyKindOf(chosen));
	const say = (message: string, sticky = false): void => app.edits?.say(message, sticky);
	const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
	async function deliver(blob: Blob, ending: string): Promise<void> {
		const name = exportFileName(result?.project?.name ?? '', ending);
		try {
			if ((await deliverFile(blob, name, { phone: coarse }, browserEnv())) === 'downloaded')
				say(S.downloaded(name));
		} catch (error) {
			console.error('saving a report failed', error);
			say(S.noFile, true);
		}
	}
	async function download(format: ReportFormat): Promise<void> {
		const id = chosen;
		if (id === null) return;
		// Also when another report was chosen since: the file was asked for all the same.
		await session.make(id, [format]);
		const file = session.file(id, format);
		if (!file) return;
		const { blob, ending } = reportFile(file, opts);
		await deliver(blob, nameOf(id) + ending);
	}
	async function print(): Promise<void> {
		if (html === null) return;
		try {
			await printReport(html, opts, () => {
				say(S.wide, true);
				return tick();
			});
		} catch (error) {
			console.error('printing a report failed', error);
			say(S.noPrint, true);
		}
	}

	/** The plan's text gets the definition; the list then shows it among the plan's own. */
	async function add(): Promise<void> {
		if (!kind || !ready) return;
		if (!(await addReport(app, kind, ready, session.names, phone))) return;
		await tick();
		update();
	}

	let section: HTMLElement | undefined = $state();
	const focus = async (selector: string): Promise<void> => {
		await tick();
		section?.querySelector<HTMLElement>(selector)?.focus();
	};
	function choose(id: string): void {
		session.chosen = id;
		show();
		if (narrow) void focus('.back');
	}
	async function back(): Promise<void> {
		const from = chosen;
		if (from !== null) {
			session.chosen = null;
			if (plan && session.reports === null) session.enter(plan);
			return focus(`[data-report="${CSS.escape(from)}"]`);
		}
		app.phoneTab = reportsFrom.tab;
		await tick();
		document.getElementById(`tab-${reportsFrom.tab}`)?.focus();
	}
	$effect(() => {
		if (!reportsFrom.focus || !section) return;
		reportsFrom.focus = false;
		void focus('.back');
	});

	const title = $derived(
		chosen === null ? S.title : chosen === CALENDAR_FILE ? S.calendar.title : nameOf(chosen),
	);
	const listed = $derived(!narrow || chosen === null);
	const detail = $derived(!narrow || chosen !== null);
	const problem = $derived.by(() => {
		const p = session.problem;
		return p && (p.report === null || p.report === chosen) ? p : null;
	});
	/** Why the plan's own reports are not listed. */
	const note = $derived.by(() => {
		if (problem?.kind === 'engine') return S.loadFailed;
		if (problem) return S.errors;
		return plan ? S.reading : errors ? S.errors : S.waiting;
	});
</script>

<section
	class="reports"
	class:narrow
	aria-labelledby="{uid}-title"
	data-testid="reports-view"
	bind:this={section}
	bind:clientWidth={width}
>
	{#if listed}
		<ReportList
			{narrow}
			{own}
			{kinds}
			{chosen}
			titleId={narrow ? `${uid}-title` : undefined}
			{note}
			onback={phone ? back : null}
			onchoose={choose}
		/>
	{/if}

	{#if detail}
		<div class="report">
			<div class="bar">
				{#if narrow}
					<button type="button" class="back" data-testid="reports-back" onclick={back}>
						<Icon name="chevronLeft" size={18} /><span class="sr-only">{S.back}</span>
					</button>
				{/if}
				<h2 id="{uid}-title">{title}</h2>
				<ReportActions
					{narrow}
					{files}
					printable={hasPage && files.length > 0}
					ready={html !== null}
					busy={session.making !== null || problem?.kind === 'plan'}
					addable={kind === null ? null : own !== null}
					onprint={print}
					onadd={add}
					ondownload={download}
				/>
			</div>

			{#if chosen === CALENDAR_FILE}
				{#if result && scenario !== null}
					<CalendarFile {result} {scenario} onsave={deliver} />
				{:else}
					<p class="line" role="status">{errors ? S.errors : S.waiting}</p>
				{/if}
			{:else}
				<ReportStatus
					{stale}
					making={session.making && {
						name: nameOf(session.making.id),
						since: session.making.since,
					}}
					{problem}
					waiting={plan ? null : errors ? S.errors : S.waiting}
					{files}
					{hasPage}
					made={html !== null || chosen === null}
					onupdate={update}
					onmake={show}
					oncancel={() => session.cancel()}
				/>
				{#if page !== null && chosen !== null}
					<div class="paper">
						<ReportFrame {page} title={S.frame(title)} onreport={choose} />
					</div>
				{/if}
			{/if}
		</div>
	{/if}
</section>

<style>
	.reports {
		display: flex;
		flex: 1 1 0;
		min-block-size: 0;
		min-inline-size: 0;
		block-size: 100%;
		background: var(--color-surface);
		font-size: var(--text-sm);
	}
	.report {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		min-block-size: 0;
		min-inline-size: 0;
	}
	.reports :global(.bar) {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		box-sizing: border-box;
		min-block-size: calc(var(--size-control) + 15px);
		min-inline-size: 0;
		padding: 7px 14px;
		border-block-end: 1px solid var(--color-gantt-border);
		background: var(--color-gantt-surface);
	}
	.reports :global(h2) {
		flex: 1 1 0;
		min-inline-size: 0;
		margin: 0;
		overflow: hidden;
		font-family: var(--font-display);
		font-size: var(--text-md);
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.reports :global(.line) {
		flex: none;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		margin: 0;
		padding: var(--space-2) var(--space-4);
		border-block-end: 1px solid var(--color-gantt-border);
	}
	.paper {
		flex: 1 1 0;
		min-block-size: 0;
		min-inline-size: 0;
	}
	.reports :global(.act) {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
		min-block-size: var(--size-control);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		white-space: nowrap;
		cursor: pointer;
	}
	.reports :global(.act:disabled) {
		opacity: 0.55;
		cursor: default;
	}
	.reports :global(.back) {
		display: inline-grid;
		place-items: center;
		flex: none;
		inline-size: var(--size-tap);
		block-size: var(--size-tap);
		margin-inline-start: calc(-1 * var(--space-2));
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-text);
		cursor: pointer;
	}
	:global([data-layout='phone'] .reports .bar) {
		padding: var(--space-1) var(--space-3) var(--space-1) var(--space-2);
	}
	.reports :global(button:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}
</style>
