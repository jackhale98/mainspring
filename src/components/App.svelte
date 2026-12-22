<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!--
	The app shell (phase-1.md 8; phase-2.md 9; ADR-0009 "Mainspring refined"). A recessed canvas
	with floating rounded panels on it, and a top bar on the canvas itself. It is as tall as the
	viewport and never scrolls as a page: only the panels inside scroll (see layouts/Base.astro).

	Over 400 lines: it is the one place that wires every layout (phone, tablet, desktop), the
	details dock and drawer, the toasts' room and the phone tabs together; splitting it would
	scatter that wiring across files that only make sense together.

	Modes (Text, Split, Visual) are per plan and remembered (src/lib/state/mode.svelte.ts);
	Cmd or Ctrl and 1, 2, 3 switch from anywhere. Text on a desktop shows the outline beside the
	editor; tablets put the outline in a drawer. Split shows the editor and the Gantt side by side
	with a draggable divider, stacked on a tablet (the Gantt above); Visual shows the Gantt alone.
	In Split and Visual the outline is the same drawer on every width. Phones show one panel at a
	time under a floating pill tab bar (Plan, Gantt, Work, People, Text).

	People (phase-3.md 9.1, T13): on a desktop and a tablet the toolbar of the chart panel (the
	Gantt's, or a People view's bar) leads with a view switcher (Gantt, Work, Workload, Resources,
	Calendar), and a phone has the People tab with Load, Lanes, Calendar and Team segments. The
	People views are a lazy chunk (people/PeopleSlot.svelte imports PeopleView.svelte when one first
	shows, and the slot is then kept mounted, as the Gantt is), and the view and segment are
	remembered per plan (lib/workload/prefs.ts).

	Work (phase-5.md, release 1) is a view of the switcher and a phone tab in the same way
	(work/WorkSlot.svelte): My work and the Board, lazy and kept mounted.

	The editor packages are a separate chunk: the editor panel is imported when a mode first shows
	it and then kept mounted, so a Visual-first load never fetches CodeMirror, and a switch keeps
	the editor's state. The Gantt is mounted when first shown and then kept, so zoom and scroll
	survive a switch. Nothing here changes the schedule: the editor commits text to the workspace
	and the runner schedules what it sees; visual edits go through the edit dispatcher
	(`app.edits`), whose toasts sit above the status strip (above the tab bar on phones, which have
	no strip: their status is the top bar's button, polish 8).
-->
<script lang="ts">
	import { onDestroy, untrack, type Component } from 'svelte';
	import { AppState, type PhoneTab } from '../lib/state/app.svelte';
	import { hookAsked, installHookLazily } from '../lib/state/hook-params';
	import { LayoutState } from '../lib/state/layout.svelte';
	import { ModeState } from '../lib/state/mode.svelte';
	import { PeopleViewState } from '../lib/state/people-view.svelte';
	import { modeForKey } from '../lib/state/shortcuts';
	import { ThemeState } from '../lib/state/theme.svelte';
	import { newOutlineView } from '../lib/state/outline';
	import { effectiveMode, modeFromParam, phoneTabFor } from '../lib/state/view-mode';
	import { canAddSubtask, type AddMode } from '../lib/gantt/add-task';
	import { addTaskPlan } from '../lib/gantt/rows-plan';
	import { strings } from '../lib/strings';
	import LazyMount from './app/LazyMount.svelte';
	import HealthLive from './health/HealthLive.svelte';
	import { addTaskFlow, headerAfter } from './gantt/add-task-flow';
	import Gantt from './gantt/Gantt.svelte';
	import PeopleSlot from './people/PeopleSlot.svelte';
	import ViewSwitcher from './people/ViewSwitcher.svelte';
	import WorkSlot from './work/WorkSlot.svelte';
	import InspectorHost from './inspector/InspectorHost.svelte';
	import Sheet from './Sheet.svelte';
	import StatusStrip from './StatusStrip.svelte';
	import SplitDivider from './app/SplitDivider.svelte';
	import TabBar from './app/TabBar.svelte';
	import Toasts from './app/Toasts.svelte';
	import TopBar from './app/TopBar.svelte';
	import { followPlan } from '../lib/state/plan-follow';
	import { AppUpdates } from '../lib/state/updates.svelte';
	import { sitePath } from '../lib/site-path';
	import { resumeSignIn, takeSignInReturn } from '../lib/state/sign-in-return';
	import { trackInputModality } from '../lib/ui/input-modality';
	import type { SourceRange } from '../lib/tjp/index';

	// Back from GitHub's sign-in page: its answer is taken out of the address before anything reads it.
	const returned = takeSignInReturn({
		url: location.href,
		replace: (url) => history.replaceState(history.state, '', url),
	});
	const params = new URLSearchParams(location.search);
	// End-to-end tests only: with ?hooks=edits the hook's module is fetched at once, and the runner
	// is built on its idle timers, which the hook can hold (edit-hooks.ts). Otherwise nothing loads.
	const editHooks = hookAsked(params, 'edits') ? import('../lib/state/edit-hooks') : null;
	const app = new AppState({
		initial: returned?.pending ? null : params.get('sample'),
		plan: returned?.pending?.plan,
		idle: editHooks?.then((m) => m.indexGate.timers),
	});
	const theme = new ThemeState();
	const linked = modeFromParam(params.get('mode'));
	const modes = new ModeState({ linked });
	app.phoneTab = phoneTabFor(linked);
	const layout = new LayoutState();
	// The chart panel's view (desktop, tablet) and the People tab's segment (phone), per plan.
	const people = new PeopleViewState({ linked: params.get('view') });
	// A newer deployed build offers a reload (ADR-0012); so does a service worker that waits (#6).
	const updates = new AppUpdates({
		url: sitePath('version.json'),
		visibility: document,
		worker: app.pwa,
		say: (m) => app.edits?.say(m),
	});
	updates.start();
	// End-to-end tests only, with ?hooks=edits: the hook's module is fetched only then (edit-hooks.ts).
	const offHooks = installHookLazily(params, 'edits', () =>
		editHooks!.then((m) => m.installEditHooks(app, params, undefined, m.indexGate)),
	);
	// End-to-end tests only, with ?hooks=files: the app's open-folder, Save to… and export, for seeding
	// (the real controls are the chooser's and the Sync panel's; files-hook.ts).
	const offFiles = installHookLazily(params, 'files', () =>
		import('../lib/state/files-hook').then((m) => m.installFilesHook(app)),
	);
	// End-to-end tests only, with ?hooks=github: the GitHub provider and its sign-in, as T15's views
	// and T7's sync will drive them (github-hook.ts).
	const offGitHub = installHookLazily(params, 'github', () =>
		import('../lib/storage/github/github-hook').then((m) => m.installGitHubHook()),
	);
	// End-to-end tests only, with ?hooks=sync: the open plan's sync controller, as T14's and T16's
	// views will drive it (sync-hook.ts).
	const offSync = installHookLazily(params, 'sync', () =>
		import('../lib/sync/sync-hook').then((m) => m.installSyncHook(app)),
	);
	onDestroy(() => {
		offSync();
		updates.stop();
		offHooks();
		offFiles();
		offGitHub();
		layout.dispose();
		theme.dispose();
		app.dispose();
	});

	// What the app asks the screen: is an editor shown (the toast's Show opens the source sheet when
	// not, phase-2.md 11.2), and bring one on screen. The closures read the live mode.
	app.shell = {
		editorShown: () => showEditor,
		showInText: (at) => showInText(at),
		showView: (view) => showView(view),
		showPerson: () => {
			if (!phone && mode !== 'text' && people.view === 'gantt') people.setView('resources');
		},
	};

	// The GitHub sheet goes on where it was once a plan is open (Save to GitHub… is about that plan).
	let resumed = returned === null;
	$effect(() => {
		if (resumed || app.workspace === null || returned === null) return;
		resumed = true;
		if (untrack(() => resumeSignIn(app, returned))) return;
		void import('../lib/strings-github').then((m) =>
			app.edits?.say(m.githubStrings.signIn.otherPlan),
		);
	});

	/** What the phone's Plan tab keeps while it is unmounted (OutlineTree `view`). */
	const planViews = { tasks: newOutlineView() };
	const loadPlanTab = () => import('./PlanTab.svelte');
	/** The task tree's code is fetched where a tree shows: a Visual-first load has none (the JS budget). */
	const loadOutline = () => import('./OutlinePanel.svelte');
	const treeFailed = () => app.edits?.say(strings.keep.loadFailed, true);
	// A phone fetches the tab once the plan is scheduled, so that the first press finds it there.
	$effect(() => {
		if (phone && app.run?.lastGood) loadPlanTab().catch(() => undefined);
	});

	// The preferences of the open plan: its mode and its dividers. A sample's copy keeps what it
	// shows and only writes under its new key (lib/state/plan-follow.ts).
	const followPrefs = followPlan(
		(key) => {
			// Another plan's outline starts at the top with nothing selected.
			Object.assign(planViews.tasks, newOutlineView());
			modes.use(key);
			app.health.use(key);
			// A new plan opens on the Gantt, whatever its key holds (ADR-0013).
			people.use(key, app.fresh);
			// A phone starts on the tab of the remembered mode.
			if (modes.choice !== null) app.phoneTab = phoneTabFor(modes.choice);
			// A new plan opens on the Gantt tab: its Add task is how the plan begins (ADR-0013).
			else if (app.fresh) app.phoneTab = 'gantt';
		},
		(key) => {
			modes.rekey(key);
			app.health.rekey(key);
			people.rekey(key);
		},
	);
	$effect(() => {
		const serial = app.openSerial;
		const key = app.planKey;
		if (key === '') return;
		untrack(() => followPrefs(serial, key));
	});

	// The focus ring follows the keyboard, not a finger (lib/ui/input-modality.ts).
	$effect(() => trackInputModality(document));

	// The service worker registers after the first schedule result, in an idle task, so a first open
	// is not slowed and the engine files come from the HTTP cache (phase-4.md 9.1, 12.2). After a
	// reused one, once the engine has also booted, so its files are still downloaded once (ADR-0015 #8).
	$effect(() => {
		const run = app.run;
		if (run?.latest && (!run.latest.cached || run.engine !== 'booting'))
			untrack(() => app.pwa.start());
	});
	// A plan kept in this browser: persistent storage is asked for, but never on a first visit (9.4).
	$effect(() => {
		if (app.keeping.keep.kind === 'stored') untrack(() => app.pwa.planKept());
	});

	// The address names a sample only while that sample is open unstored (`?sample=` opens it, the
	// way a link does). Once another plan is open (the sample's copy, a new plan, another choice) the
	// address drops it, so a reload opens the last plan (phase-4.md 18.7).
	$effect(() => {
		const key = app.planKey;
		if (key === '' || !params.has('sample') || params.get('sample') === key) return;
		params.delete('sample');
		const url = new URL(location.href);
		url.searchParams.delete('sample');
		history.replaceState(history.state, '', url);
	});

	// Plan health reads the newest good result and the index of its text; the report is made in an
	// idle task and the checks are a chunk of their own (health.svelte.ts).
	// The pair is the result and the index of the text it was made from: while the text has moved on
	// (a key typed, a newer run not back yet) the report stays the last one that matched, so a fix is
	// never made from a result and an index that disagree.
	$effect(() => {
		const run = app.run;
		const good = run?.lastGood ?? null;
		if (run === null || good === null) {
			untrack(() => app.health.offer(null, null));
			return;
		}
		if (run.indexVersion !== good.workspaceVersion) return;
		const { result } = good;
		const { index } = run;
		untrack(() => app.health.offer(result, index));
	});

	const kind = $derived(layout.kind);
	// A sheet layout selects on a first tap and opens the details on a second (inspector.svelte.ts).
	$effect(() => {
		app.inspector.secondTapOpens = kind !== 'desktop';
	});
	const phone = $derived(kind === 'phone');
	// A phone shows the app's own messages (a refused undo) in the compact strip, not in a note.
	$effect(() => {
		app.compactMessages = phone;
	});
	const mode = $derived(effectiveMode(modes.choice, kind));
	/** The chart panel: the phone's Gantt tab, or the desktop and tablet panel (switcher and view). */
	const showChart = $derived(phone ? app.phoneTab === 'gantt' : mode !== 'text');
	/** The Gantt itself: the chart panel, unless a desktop or tablet view other than Gantt is chosen. */
	const showGantt = $derived(showChart && (phone || people.view === 'gantt'));
	/** A People view is on screen: the phone's People tab, or a view of the switcher. */
	const showPeople = $derived(
		phone ? app.phoneTab === 'people' : showChart && !showGantt && people.view !== 'work',
	);
	/** Work is on screen: the phone's Work tab, or a view of the switcher. */
	const showWork = $derived(phone ? app.phoneTab === 'work' : showChart && people.view === 'work');
	/**
	 * The details are on screen with the Gantt, and with the people table (the Resources view, the
	 * phone's Team segment), where they are the selected person's (phase-3.md 9.1, 9.6).
	 */
	let askedOn = $state<PhoneTab | null>(null);
	const askedDetails = $derived(phone && askedOn === app.phoneTab);
	// Asked for on the phone's Plan or Work tab, for as long as they are open there: another tab forgets it.
	$effect(() => {
		if (askedOn !== null && (app.phoneTab !== askedOn || !app.inspector.sheet)) askedOn = null;
	});
	function openDetails(): void {
		// The details read what the Gantt draws, so it is made (hidden) if this visit has not yet.
		ganttSeen = true;
		app.inspector.collapsed = false;
		app.inspector.show();
		askedOn = app.phoneTab;
	}
	const showDetails = $derived(
		showGantt ||
			askedDetails ||
			(!phone && showWork) ||
			(showPeople && (phone ? people.segment === 'team' : people.view === 'resources')),
	);
	const showEditor = $derived(phone ? app.phoneTab === 'text' : mode !== 'visual');
	// The details beside the people table talk about people when nothing is selected.
	$effect(() => {
		app.inspector.peopleView = showPeople && showDetails;
	});
	const split = $derived(!phone && mode === 'split');
	/** The Gantt is mounted when first shown and then kept, so zoom and scroll survive a switch. */
	let ganttSeen = $state(false);
	$effect(() => {
		// The side panel beside the board reads what the Gantt draws, so it is made then too, hidden.
		if (showGantt || (showWork && !phone)) ganttSeen = true;
		// So do the details of a task beside the lanes.
		if (showDetails && !phone && app.selectedTask !== null) ganttSeen = true;
	});
	/** The People views are mounted when first shown and then kept, as the Gantt is (scroll, zoom). */
	let peopleSeen = $state(false);
	$effect(() => {
		if (showPeople) peopleSeen = true;
	});
	/** The Work view is mounted when first shown and then kept, as the People views are. */
	let workSeen = $state(false);
	$effect(() => {
		if (showWork) workSeen = true;
	});
	/** The editor panel is imported (with CodeMirror) when first shown, and then kept mounted. */
	let EditorPanel = $state.raw<Component<{
		app: AppState;
		ws: NonNullable<AppState['workspace']>;
		layout: typeof kind;
	}> | null>(null);
	$effect(() => {
		// Not while the last plan is being restored (no plan key yet): until its remembered mode is
		// known, the layout's default would show an editor that a Visual plan never needs.
		if (showEditor && EditorPanel === null && app.planKey !== '') {
			void import('./EditorPanel.svelte').then((m) => (EditorPanel = m.default));
		}
	});

	/**
	 * The outline is a drawer on tablets, and on a desktop in Split and Visual, where the Gantt's
	 * task column is the outline. Text on a desktop has it beside the editor; phones have a tab.
	 */
	const drawer = $derived(kind === 'tablet' || (kind === 'desktop' && mode !== 'text'));
	$effect(() => {
		if (!drawer) untrack(() => (app.outlineOpen = false));
	});
	/**
	 * The notice under the top bar (PlanNotice.svelte, lazy): read-only, could not open, cleared,
	 * changes the store or another tab refused. Its chunk also holds Settings and the install hint
	 * (T17), which are loaded when Settings is asked for and on a visit after plans were kept. Where the plan is kept is the top bar's sync status
	 * control (T14), on every layout; the notice says in words what the control's icon cannot.
	 */
	/** The notice chunk failed while only the install hint wanted it (onfail below). */
	let noticeFailed = $state(false);
	const planNotice = $derived(
		app.readOnly ||
			app.keeping.cleared ||
			app.keeping.unopened !== null ||
			(app.keeping.keep.kind === 'failed' && app.unkept),
	);

	let body: HTMLElement | undefined = $state();
	const axis = $derived(kind === 'desktop' ? 'col' : 'row');
	const ratio = $derived(axis === 'col' ? modes.ratios.col : modes.ratios.row);
	/** The editor (side by side) or the Gantt (stacked, above) takes `ratio`; the divider is the gap. */
	/**
	 * The details dock beside the chart when the chart keeps at least `CHART_MIN` px of width
	 * with the panel in (Split shares the width with the editor, by the divider's ratio);
	 * otherwise they are a rail and a drawer over the chart. Measured on `.work`, which docking
	 * does not change. Before the first measure: docked.
	 *
	 * The divider's ratio is a share of `.body`, and docking changes `.body`'s width: with the
	 * pointer still, the same position is a different ratio on either side of the threshold, so a
	 * drag that crosses it would dock and undock the panel every frame (polish item 14). The mode is
	 * therefore held from the start of a drag and settles once, when it ends.
	 */
	const CHART_MIN = 640;
	const PANEL_SLOT = 328;
	let workW = $state(0);
	const chartShare = $derived(split && axis === 'col' ? 1 - ratio : 1);
	const wantDock = $derived(workW === 0 || (workW - PANEL_SLOT) * chartShare >= CHART_MIN);
	let heldDock = $state<boolean | null>(null);
	const dock = $derived(heldDock ?? wantDock);
	function holdDock(): void {
		heldDock = wantDock;
	}
	// A drag that ends by the divider going away (another mode) settles too.
	$effect(() => {
		if (!split) heldDock = null;
	});
	const splitTracks = $derived(`minmax(0, ${ratio}fr) var(--gap-panel) minmax(0, ${1 - ratio}fr)`);

	/**
	 * The toasts sit just above the footer (the status strip), so they never cover
	 * the status or its reload button; on a phone, which has no footer, just above the tab bar.
	 * That element's distance from the viewport's bottom, measured whenever it or the viewport
	 * changes size.
	 */
	let footer: HTMLElement | undefined = $state();
	let tabDock: HTMLElement | undefined = $state();
	let toastBottom = $state<number | null>(null);
	$effect(() => {
		const el = phone ? tabDock : footer;
		if (!el) return;
		const measure = (): void => {
			toastBottom = Math.max(0, Math.round(window.innerHeight - el.getBoundingClientRect().top));
		};
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		ro.observe(document.documentElement);
		window.addEventListener('resize', measure);
		measure();
		return () => {
			ro.disconnect();
			window.removeEventListener('resize', measure);
		};
	});

	/**
	 * Where the toasts stand: above the footer, and above an open details sheet, which covers the
	 * footer. At full height there is no room above the sheet, so they sit over its bottom instead
	 * (the toasts are above the sheet in z-order), where Undo stays reachable.
	 */
	const toastRoom = $derived(
		Math.max(
			toastBottom ?? 0,
			app.inspector.sheetHeight > 0 && app.inspector.detent !== 'full'
				? app.inspector.sheetHeight
				: 0,
			// The health sheet (a tablet's) clears the toasts in the same way.
			app.health.sheetHeight > 0 && app.health.detent !== 'full' ? app.health.sheetHeight : 0,
		),
	);

	function onkeydown(event: KeyboardEvent): void {
		const next = phone ? null : modeForKey(event);
		if (next === null) return;
		event.preventDefault();
		modes.set(next);
	}

	/**
	 * The inspector's "Show in text": the editor has to be on screen first (Split, or Text on a
	 * phone), then the range is revealed in it.
	 */
	function showInText(at: SourceRange): void {
		if (phone) modes.set('text');
		else if (mode === 'visual') modes.set('split');
		app.showRange(at);
	}

	/**
	 * Add task (+) on the phone's Plan tab: the list asks for the name in place (PlanAddTask.svelte), and
	 * the task is added and selected there (T38; user, 2026-12-22). The Gantt's own flow, without its details.
	 */
	function addFromPlan(mode: AddMode, name: string): Promise<string | null> {
		return addTaskFlow(
			{
				app,
				name,
				plan: () => app.edits,
				headerOf: (edit) => headerAfter(app, edit),
				add: (a) =>
					app.edits
						? app.edits.dispatchPlan(addTaskPlan(a.anchor, a.mode, a.name))
						: Promise.resolve({ status: 'cancelled' }),
				reveal: () => undefined,
			},
			mode,
		);
	}

	// The Plan tab's tree highlights what the app has selected (the Gantt, the text or the
	// inspector may have moved it since the tree was last on screen): seeded before it mounts.
	$effect.pre(() => {
		if (!phone || app.phoneTab !== 'plan') return;
		const key = app.selectedTask;
		untrack(() => {
			planViews.tasks.selected = key;
			planViews.tasks.focus = key;
		});
	});

	/**
	 * A view asked for by another one (a finding's "Open in Workload", "Show in Gantt"): the Gantt,
	 * the heatmap or the calendar, on the phone's tab and segment or in the chart panel's switcher.
	 */
	function showView(view: 'gantt' | 'workload' | 'calendar'): void {
		if (phone) {
			if (view === 'gantt') app.phoneTab = 'gantt';
			else {
				app.phoneTab = 'people';
				people.setSegment(view === 'workload' ? 'load' : 'calendar');
			}
			return;
		}
		if (mode === 'text') modes.set('split');
		people.setView(view);
	}

	/** The empty state's "write them in Text": the editor on screen (a phone's Text tab). */
	function openText(): void {
		modes.set('text');
		app.phoneTab = 'text';
	}

	function pickTab(tab: PhoneTab): void {
		if (tab === 'text') modes.set('text');
		else if (tab === 'gantt') modes.set('visual');
	}
</script>

<!-- The view switcher, one copy in the Gantt's toolbar, one in a People view's bar and one in the Work view's (ids differ). -->
{#snippet ganttSwitcher()}
	<ViewSwitcher view={people.view} onchange={(v) => people.setView(v)} scope="gantt" />
{/snippet}
{#snippet peopleSwitcher()}
	<ViewSwitcher view={people.view} onchange={(v) => people.setView(v)} scope="people" />
{/snippet}
{#snippet workSwitcher()}
	<ViewSwitcher view={people.view} onchange={(v) => people.setView(v)} scope="work" />
{/snippet}

<svelte:window {onkeydown} />

<div class="app" data-layout={kind}>
	<TopBar {app} {theme} layout={kind} {mode} {drawer} {updates} onmode={(m) => modes.set(m)} />
	<div class="notice-slot">
		<LazyMount
			when={planNotice || app.settingsOpen || (app.pwa.hintMay && !noticeFailed)}
			load={() => import('./app/PlanNotice.svelte')}
			props={{ app, updates }}
			onfail={() => {
				// Settings asked again later tries the import again; the hint alone stays quiet.
				noticeFailed = true;
				if (app.settingsOpen) {
					app.settingsOpen = false;
					app.edits?.say(strings.keep.loadFailed, true);
				}
			}}
		/>
	</div>
	{#if phone}
		<!-- A phone's messages are one compact line under the top bar, in the flow (Toasts.svelte). -->
		<Toasts {app} phone />
	{/if}
	<div class="work" bind:clientWidth={workW}>
		<main
			id="main"
			class="body"
			data-mode={mode}
			data-axis={split ? axis : undefined}
			tabindex="-1"
			bind:this={body}
			style:grid-template-columns={split && axis === 'col' ? splitTracks : undefined}
			style:grid-template-rows={split && axis === 'row' ? splitTracks : undefined}
		>
			{#if kind === 'desktop' && mode === 'text'}
				<aside class="panel outline" aria-label={strings.outline.title}>
					<LazyMount when={true} load={loadOutline} props={{ app }} onfail={treeFailed} />
				</aside>
			{/if}
			{#if phone}
				<div
					id="panel-plan"
					class="panel plan"
					role="tabpanel"
					aria-labelledby="tab-plan"
					hidden={app.phoneTab !== 'plan'}
				>
					<!-- Unmounted while another tab shows: a plan of hundreds of tasks is thousands of nodes. The
				     collapse state is the app's; the scroll and the selection are kept in `planViews`. -->
					{#if app.phoneTab === 'plan'}
						<div class="grow">
							<LazyMount
								when={true}
								load={loadPlanTab}
								props={{
									app,
									view: planViews.tasks,
									add: app.readOnly
										? undefined
										: {
												hasSelection: app.selectedTask !== null,
												canSubtask: canAddSubtask(app.outline.byKey, app.selectedTask),
												onadd: addFromPlan,
											},
									ontext: openText,
									ondetails: openDetails,
								}}
								onfail={treeFailed}
							/>
						</div>
					{/if}
				</div>
			{/if}
			<div
				id="panel-text"
				class="panel text"
				role={phone ? 'tabpanel' : undefined}
				aria-labelledby={phone ? 'tab-text' : undefined}
				hidden={!showEditor}
			>
				{#if app.phase === 'failed'}
					<p class="message error" role="alert">{app.loadError}</p>
				{:else if app.workspace && EditorPanel}
					{#key app.workspace}
						<!-- Read-only (another tab has the plan): the editor is made again, not editable. -->
						{#key app.readOnly}
							<EditorPanel {app} ws={app.workspace} layout={kind} />
						{/key}
					{/key}
				{:else}
					<p class="message">{strings.topBar.loading}</p>
				{/if}
			</div>
			{#if split}
				<SplitDivider
					{axis}
					value={ratio}
					container={body}
					onchange={(v) => modes.setRatio(axis, v)}
					onbegin={holdDock}
					oncommit={() => {
						heldDock = null;
						modes.saveRatios();
					}}
				/>
			{/if}
			<!-- The chart panel: the Gantt, or on a desktop and a tablet a People view, each with the view
			     switcher in its toolbar; on a phone the Gantt alone, and People is its own tab (below). -->
			{#if ganttSeen || (!phone && showChart)}
				<div
					id="panel-gantt"
					class="panel gantt"
					role={phone ? 'tabpanel' : undefined}
					aria-labelledby={phone ? 'tab-gantt' : undefined}
					hidden={!showChart}
				>
					<div id="views-body" class="views-body">
						{#if ganttSeen}
							<div class="gantt-host" hidden={!showGantt}>
								<Gantt
									{app}
									{phone}
									tableRatio={modes.table}
									ontable={(v) => modes.setTable(v)}
									ontablecommit={() => modes.saveTable()}
									ontext={showEditor ? undefined : openText}
									toolbarLead={phone ? undefined : ganttSwitcher}
									active={showGantt}
								/>
							</div>
						{/if}
						{#if !phone && peopleSeen}
							<div class="view-host" hidden={!showPeople}>
								<PeopleSlot
									{app}
									{people}
									phone={false}
									desktop={kind === 'desktop'}
									lead={peopleSwitcher}
								/>
							</div>
						{/if}
						{#if !phone && workSeen}
							<div class="view-host" hidden={!showWork}>
								<WorkSlot
									{app}
									phone={false}
									active={showWork}
									ondetails={kind === 'desktop' && dock && !app.inspector.collapsed
										? undefined
										: openDetails}
									lead={workSwitcher}
								/>
							</div>
						{/if}
					</div>
				</div>
			{/if}
			{#if phone}
				<div
					id="panel-work"
					class="panel"
					role="tabpanel"
					aria-labelledby="tab-work"
					hidden={!showWork}
				>
					{#if workSeen}<WorkSlot {app} phone active={showWork} ondetails={openDetails} />{/if}
				</div>
				<div
					id="panel-people"
					class="panel people"
					role="tabpanel"
					aria-labelledby="tab-people"
					hidden={!showPeople}
				>
					{#if peopleSeen}<PeopleSlot {app} {people} phone />{/if}
				</div>
			{/if}
		</main>
		<InspectorHost
			{app}
			layout={kind}
			{dock}
			measured={workW > 0}
			active={showDetails}
			onshowtext={showInText}
			onshowcalendar={() => (phone ? people.setSegment('calendar') : people.setView('calendar'))}
		/>
	</div>
	{#if phone}
		<!-- No footer on a phone: the panels run down to the tab bar. The status is the top bar's
		     button; this hidden group keeps the runs spoken (StatusStrip). -->
		<StatusStrip {app} {updates} phone quiet={showGantt} />
		<div class="tab-dock" bind:this={tabDock}><TabBar {app} onchange={pickTab} /></div>
	{:else}
		<div class="footer" bind:this={footer}>
			<StatusStrip {app} {updates} phone={false} quiet={showGantt} />
		</div>
	{/if}
	{#if !phone}<Toasts {app} bottom={toastRoom} />{/if}
	{#if drawer}
		<Sheet
			open={app.outlineOpen}
			side="start"
			title={strings.outline.title}
			closeLabel={strings.panels.outlineClose}
			onclose={() => (app.outlineOpen = false)}
		>
			<LazyMount
				when={app.outlineOpen}
				load={loadOutline}
				props={{ app, showTitle: false }}
				onfail={treeFailed}
			/>
		</Sheet>
	{/if}
	<HealthLive {app} />
	{#if kind !== 'desktop'}
		<!-- A tablet's bottom sheet and a phone's full-height one (phase-3.md 9.1); a desktop has the tab. -->
		<LazyMount
			when={app.health.open}
			load={() => import('./health/HealthSheet.svelte')}
			props={{ app, phone }}
			onfail={() => {
				app.health.hide();
				app.edits?.say(strings.health.loadFailed, true);
			}}
		/>
	{/if}
	<LazyMount when={app.docsOpen} load={() => import('./DocsSheet.svelte')} props={{ app }} />
	<LazyMount
		when={app.newPlanOpen}
		load={() => import('./app/NewPlanSheet.svelte')}
		props={{ app }}
	/>
	<!-- "Which plan?" and "save anyway?" (T15): asked by a folder or file open, Save to… and Export. -->
	<LazyMount
		when={app.planQuestion !== null || app.lossyQuestion !== null}
		load={() => import('./app/FilesQuestions.svelte')}
		props={{ app }}
		onfail={() => {
			app.planQuestion?.answer(null);
			app.lossyQuestion?.answer(false);
		}}
	/>
	<!-- Open from GitHub…, Save to GitHub… and Reconnect (T15): sign in, pick a repository and a folder. -->
	<LazyMount
		when={app.githubAsk !== null}
		load={() => import('./storage/GitHubSheet.svelte')}
		props={{ app }}
		onfail={() => {
			app.githubAsk?.done?.(false);
			app.githubAsk = null;
			app.edits?.say(strings.keep.loadFailed, true);
		}}
	/>
</div>

<style>
	.app {
		display: grid;
		grid-template-rows: auto auto minmax(0, 1fr) auto auto;
		block-size: 100%;
		max-block-size: 100dvh;
		padding-inline: max(var(--gap-panel), env(safe-area-inset-left))
			max(var(--gap-panel), env(safe-area-inset-right));
		background: var(--color-bg);
	}
	.app[data-layout='phone'] {
		grid-template-rows: auto auto auto minmax(0, 1fr) auto;
		padding-inline: max(10px, env(safe-area-inset-left)) max(10px, env(safe-area-inset-right));
	}
	/* The Gantt and its inspector side by side on a desktop; the body is what the Split divider
	   measures, so the inspector sits outside it. */
	.work {
		position: relative;
		display: flex;
		gap: var(--gap-panel);
		min-block-size: 0;
		min-inline-size: 0;
	}
	.body {
		flex: 1 1 0;
		min-inline-size: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr);
		min-block-size: 0;
		outline: none;
	}
	.app[data-layout='desktop'] .body:not([data-axis]) {
		gap: var(--gap-panel);
	}
	.app[data-layout='desktop'] .body[data-mode='text'] {
		grid-template-columns: var(--size-outline) minmax(0, 1fr);
	}
	/* A tablet stacks the two in Split, the Gantt above the editor (the divider is the gap). */
	.app[data-layout='tablet'] .body[data-axis='row'] .gantt {
		order: -1;
	}
	.app[data-layout='tablet'] .body[data-axis='row'] .text {
		order: 1;
	}
	.app[data-layout='tablet'] .body[data-axis='row'] {
		grid-template-columns: minmax(0, 1fr);
	}
	/* Floating panels: a card on the canvas (ADR-0009: radius 16, layered soft shadow). */
	.panel {
		min-block-size: 0;
		min-inline-size: 0;
		overflow: hidden;
		border-radius: var(--radius-panel);
		background: var(--color-surface);
		box-shadow: var(--shadow-panel);
	}
	.panel[hidden] {
		display: none;
	}
	.app[data-layout='phone'] .panel {
		border-radius: 18px;
	}
	.plan,
	.panel.gantt:not([hidden]) {
		display: flex;
		flex-direction: column;
	}
	/* What the chart panel shows under the view switcher (a desktop or a tablet) or alone (a phone). */
	.views-body {
		flex: 1 1 0;
		display: flex;
		flex-direction: column;
		min-block-size: 0;
	}
	.gantt-host,
	.view-host {
		flex: 1 1 0;
		min-block-size: 0;
	}
	.gantt-host[hidden],
	.view-host[hidden] {
		display: none;
	}
	.grow {
		flex: 1 1 0;
		min-block-size: 0;
	}
	/* The notice under the top bar takes no room while it shows nothing. */
	.notice-slot {
		min-inline-size: 0;
	}
	/* The footer: the status strip on a floating bar, off the phone's panels. */
	.footer {
		min-inline-size: 0;
		margin-block-start: var(--gap-panel);
		margin-block-end: var(--gap-panel);
		overflow: hidden;
		border-radius: 14px;
		background: var(--color-surface);
		box-shadow: var(--shadow-chip);
	}
	.message {
		margin: 0;
		padding: var(--space-6) var(--gutter);
		color: var(--color-text-muted);
	}
	.message.error {
		color: var(--color-diagnostic-error);
	}
</style>
