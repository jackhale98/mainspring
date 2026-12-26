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

	A desktop and a tablet have a bar on the left (app/SideBar.svelte; ADR-0025): the views (Gantt,
	Work, Workload, People, Calendar), and at its foot the outline, Health, the theme and Settings. The
	letter shortcuts are listened for here (lib/state/keys.ts).

	People (phase-3.md 9.1, T13): three of the bar's views, and on a phone the People tab with Load,
	Lanes, Calendar and Team segments. The
	People views are a lazy chunk (people/PeopleSlot.svelte imports PeopleView.svelte when one first
	shows, and the slot is then kept mounted, as the Gantt is), and the view and segment are
	remembered per plan (lib/workload/prefs.ts).

	Work (phase-5.md, release 1) is a view of the bar and a phone tab in the same way
	(work/WorkSlot.svelte): My work and the Board, lazy and kept mounted.

	The editor packages are a separate chunk: the editor panel is imported when a mode first shows
	it and then kept mounted, so a Visual-first load never fetches CodeMirror, and a switch keeps
	the editor's state. The Gantt is mounted when first shown and then kept, so zoom and scroll
	survive a switch. Nothing here changes the schedule: the editor commits text to the workspace
	and the runner schedules what it sees; visual edits go through the edit dispatcher
	(`app.edits`), whose toasts sit at the window's foot (on phones in the page, under the top bar).
	The plan's status is the top bar's button on every layout (app/StatusButton.svelte).
-->
<script lang="ts">
	import { onDestroy, tick, untrack, type Component } from 'svelte';
	import { AppState, type PhoneTab } from '../lib/state/app.svelte';
	import { hookAsked, installHookLazily } from '../lib/state/hook-params';
	import { LayoutState } from '../lib/state/layout.svelte';
	import { ModeState } from '../lib/state/mode.svelte';
	import { PeopleViewState } from '../lib/state/people-view.svelte';
	import { appKeys } from '../lib/state/app-keys.svelte';
	import { KeySequence, type AppCommand, type AppKeyEvent } from '../lib/state/keys';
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
	import WorkSlot from './work/WorkSlot.svelte';
	import InspectorHost from './inspector/InspectorHost.svelte';
	import Sheet from './Sheet.svelte';
	import StatusStrip from './StatusStrip.svelte';
	import SplitDivider from './app/SplitDivider.svelte';
	import SideBar from './app/SideBar.svelte';
	import TabBar from './app/TabBar.svelte';
	import Toasts from './app/Toasts.svelte';
	import TopBar from './app/TopBar.svelte';
	import { followPlan } from '../lib/state/plan-follow';
	import { AppUpdates } from '../lib/state/updates.svelte';
	import { sitePath } from '../lib/site-path';
	import { resumeSignIn, takeSignInReturn } from '../lib/state/sign-in-return';
	import { trackInputModality } from '../lib/ui/input-modality';
	import { originOf, type View } from '../lib/state/selection.svelte';
	import type { SourceRange } from '../lib/tjp/index';

	// Back from GitHub's sign-in page: its answer is taken out of the address before anything reads it.
	const returned = takeSignInReturn({
		url: location.href,
		replace: (url) => history.replaceState(history.state, '', url),
	});
	/** An answer to Ask for updates (ADR-0024) opens the app: it is taken out of the address as it is read. */
	function takeReply(): { readonly reply: string } | null {
		const reply = location.hash;
		if (!reply.startsWith('#reply=')) return null;
		history.replaceState(history.state, '', location.pathname + location.search);
		return { reply };
	}
	const params = new URLSearchParams(location.search);
	// End-to-end tests only: with ?hooks=edits the hook's module is fetched at once, and the runner
	// is built on its idle timers, which the hook can hold (edit-hooks.ts). Otherwise nothing loads.
	const editHooks = hookAsked(params, 'edits') ? import('../lib/state/edit-hooks') : null;
	const app = new AppState({
		initial: returned?.pending ? null : params.get('sample'),
		plan: returned?.pending?.plan,
		idle: editHooks?.then((m) => m.indexGate.timers),
	});
	app.updatesAsk = takeReply();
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
	/** The chart panel: the phone's Gantt tab, or the desktop and tablet panel with the bar's view. */
	const showChart = $derived(phone ? app.phoneTab === 'gantt' : mode !== 'text');
	/** The Gantt itself: the chart panel, unless a desktop or tablet view other than Gantt is chosen. */
	const showGantt = $derived(showChart && (phone || people.view === 'gantt'));
	/** Costs is on screen (ADR-0030): the bar's view, or a phone's screen without a tab. */
	const showCosts = $derived(
		phone ? app.phoneTab === 'costs' : showChart && people.view === 'costs',
	);
	/** So is Reports (ADR-0031). */
	const showReports = $derived(
		phone ? app.phoneTab === 'reports' : showChart && people.view === 'reports',
	);
	/** A People view is on screen: the phone's People tab, or a view of the bar. */
	const showPeople = $derived(
		phone
			? app.phoneTab === 'people'
			: showChart && !showGantt && people.view !== 'work' && !showCosts && !showReports,
	);
	/** Work is on screen: the phone's Work tab, or a view of the bar. */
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
		app.inspector.show();
		askedOn = app.phoneTab;
	}
	const showDetails = $derived(
		showGantt ||
			askedDetails ||
			(!phone && (showWork || showCosts)) ||
			(showPeople && (phone ? people.segment === 'team' : people.view === 'resources')),
	);
	// Something selected in a view opens a desktop's panel again (ADR-0025 #3); the cursor in the text
	// does not, or typing would move the page about.
	let selections = untrack(() => app.selection.serial);
	$effect(() => {
		const { serial, current } = app.selection;
		if (serial === selections) return;
		selections = serial;
		if (kind !== 'desktop' || current === null || originOf(current) === 'text') return;
		// A cell of the Workload and days of the Calendar have details of their own, in the view.
		const has = current.kind !== 'cell' && current.kind !== 'days';
		untrack(() => (has ? app.inspector.show() : app.inspector.hide()));
	});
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
		if (showGantt || ((showWork || showCosts) && !phone)) ganttSeen = true;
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
	 * otherwise they are a drawer over it. Measured on `.work`, which docking
	 * does not change. Before the first measure: docked.
	 *
	 * The divider's ratio is a share of `.body`, and docking changes `.body`'s width: with the
	 * pointer still, the same position is a different ratio on either side of the threshold, so a
	 * drag that crosses it would dock and undock the panel every frame (polish item 14). The mode is
	 * therefore held from the start of a drag and settles once, when it ends.
	 */
	const CHART_MIN = 540;
	/** `--size-inspector` and the gap before it. */
	const PANEL_SLOT = 384;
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
	 * Where the toasts of a desktop and a tablet stand: at the window's foot, and above an open sheet.
	 * At full height there is no room above the sheet, so they sit over its bottom instead (the toasts
	 * are above the sheet in z-order), where Undo stays reachable.
	 */
	const toastRoom = $derived(
		Math.max(
			8,
			app.inspector.sheetHeight > 0 && app.inspector.detent !== 'full'
				? app.inspector.sheetHeight
				: 0,
			// The health sheet (a tablet's) clears the toasts in the same way.
			app.health.sheetHeight > 0 && app.health.detent !== 'full' ? app.health.sheetHeight : 0,
		),
	);

	function onkeydown(event: KeyboardEvent): void {
		if (phone) return;
		const next = modeForKey(event);
		const command = next === null && lettersOn() ? keys.first(event) : null;
		if (next === null && command === null) return;
		event.preventDefault();
		if (next !== null) modes.set(next);
		else if (command !== null) run(command);
	}

	/** The letter shortcuts (ADR-0025 #10): not on a phone, not under a dialog. */
	const keys = new KeySequence();
	const lettersOn = (): boolean => !phone && appKeys.on && !document.querySelector(':modal');
	$effect.pre(() => {
		appKeys.phone = phone;
	});
	/** The letter after `G` is taken before the list that has the focus sees it (keys.ts). */
	function onkeydowncapture(event: AppKeyEvent & KeyboardEvent): void {
		void app.loadCosts();
		const command = lettersOn() ? keys.second(event) : null;
		if (command === null) return;
		event.preventDefault();
		event.stopPropagation();
		run(command);
	}
	/** A control that is on screen, by the shortcut it carries (`data-app-key`). */
	const control = (key: string): HTMLElement | undefined =>
		[...document.querySelectorAll<HTMLElement>(`[data-app-key="${key}"]`)].find(
			(el) => el.getClientRects().length > 0,
		);
	/** Focuses what is there in a moment: a tablet's sheet is a chunk (about 2 s of frames at most). */
	function focusSoon(selector: string, frames = 0): void {
		void tick().then(() => {
			const el = document.querySelector<HTMLElement>(selector);
			if (el) el.focus();
			else if (frames < 120) requestAnimationFrame(() => focusSoon(selector, frames + 1));
		});
	}
	let details: InspectorHost | undefined = $state();
	function run(command: AppCommand): void {
		switch (command) {
			case 'help':
				appKeys.listOpen = true;
				return;
			case 'add':
			case 'filter':
			case 'settings': {
				if (command === 'settings' && app.inspector.projectOpen) {
					focusSoon('[data-testid="settings-panel"] summary');
					return;
				}
				// The view's own button: what it opens, where it opens and what it refuses stay the button's.
				const el = control(command);
				// A task added now would not be the one the link in the making is waiting for.
				if (command === 'add' && document.querySelector('[data-testid="link-banner"]')) return;
				if (!el) {
					app.edits?.say(command === 'add' ? strings.panels.noAdd : strings.panels.noFilter);
					return;
				}
				el.focus();
				if (!el.matches('select')) el.click();
				return;
			}
			case 'details':
				// The focus stays where it is: in a field, the next `D` would be typed into it.
				if (details?.isOpen()) details.close();
				else if (!showDetails) app.edits?.say(strings.panels.noDetails);
				else if (app.selection.current !== null) app.inspector.show();
				else app.edits?.say(strings.panels.selectFirst);
				return;
			case 'health':
				app.health.show();
				focusSoon('[data-testid="inspector"] button, dialog[open] button');
				return;
			default:
				openView(command);
				void tick().then(() =>
					document
						.querySelector<HTMLElement>(`[data-view-switcher] [data-choice="${command}"]`)
						?.focus(),
				);
		}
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
	function showView(view: View): void {
		if (phone) {
			if (view === 'gantt' || view === 'costs' || view === 'reports') app.phoneTab = view;
			else {
				app.phoneTab = 'people';
				people.setSegment(
					view === 'workload' ? 'load' : view === 'resources' ? 'team' : 'calendar',
				);
			}
			return;
		}
		openView(view);
	}
	/** A view of the bar: in Text it comes up beside the text. */
	function openView(view: View): void {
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

<!-- An answer opened in this tab changes only what is after the #. -->
<svelte:window
	{onkeydown}
	{onkeydowncapture}
	onpointerdowncapture={app.loadCosts}
	onhashchange={() => (app.updatesAsk = takeReply() ?? app.updatesAsk)}
/>

<div class="app" data-layout={kind}>
	{#if !phone}
		<SideBar
			{app}
			{theme}
			desktop={kind === 'desktop'}
			view={mode === 'text' ? null : people.view}
			onview={openView}
			{drawer}
		/>
	{/if}
	<TopBar {app} {theme} layout={kind} {mode} {updates} onmode={(m) => modes.set(m)} />
	<div class="notice-slot">
		<!-- A plan with recorded work that does not schedule: what helps (release 10). -->
		<LazyMount
			when={app.run?.status === 'errors' &&
				(app.index?.project?.attrs.some((a) => a.keyword === 'trackingscenario') ?? false)}
			load={() => import('./freeze/load').then((m) => m.loadWayOut())}
			props={{ app }}
		/>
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
			<!-- The chart panel: the Gantt, or on a desktop and a tablet the bar's other views; on a phone the
			     Gantt alone, and People is its own tab (below). -->
			{#if ganttSeen || showCosts || showReports || (!phone && showChart)}
				<div
					id="panel-gantt"
					class="panel gantt"
					role={phone && !showCosts && !showReports ? 'tabpanel' : undefined}
					aria-labelledby={phone && !showCosts && !showReports ? 'tab-gantt' : undefined}
					hidden={!showChart && !showCosts && !showReports}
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
									active={showGantt}
								/>
							</div>
						{/if}
						{#if !phone && peopleSeen}
							<div class="view-host" hidden={!showPeople}>
								<PeopleSlot {app} {people} phone={false} desktop={kind === 'desktop'} />
							</div>
						{/if}
						{#if !phone && workSeen}
							<div class="view-host" hidden={!showWork}>
								<WorkSlot
									{app}
									phone={false}
									active={showWork}
									ondetails={kind === 'desktop' && dock && app.inspector.sheet
										? undefined
										: openDetails}
								/>
							</div>
						{/if}
						{#if showCosts}
							<LazyMount
								when
								load={() => import('./costs/CostsView.svelte')}
								props={{ app, phone, ondetails: openDetails }}
								onfail={treeFailed}
							/>
						{/if}
						{#if showReports}
							<LazyMount
								when
								load={() => import('./reports/ReportsView.svelte')}
								props={{ app, phone }}
								onfail={treeFailed}
							/>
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
			bind:this={details}
			{app}
			{theme}
			{updates}
			layout={kind}
			{dock}
			active={showDetails}
			people={showPeople}
			onshowtext={showInText}
			onshowcalendar={() => (phone ? people.setSegment('calendar') : people.setView('calendar'))}
		/>
	</div>
	<!-- The status is the top bar's button; this hidden group keeps the runs spoken (StatusStrip). -->
	<StatusStrip {app} quiet={showGantt} />
	{#if phone}<TabBar {app} onchange={pickTab} />{/if}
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
	<LazyMount
		when={appKeys.listOpen}
		load={() => import('./app/ShortcutsSheet.svelte')}
		props={{ phone }}
		onfail={() => {
			appKeys.listOpen = false;
			app.edits?.say(strings.keep.loadFailed, true);
		}}
	/>
	<LazyMount
		when={app.updatesAsk !== null}
		load={() => import('./updates/UpdatesSheet.svelte')}
		props={{ app }}
		onfail={() => {
			app.updatesAsk = null;
			app.edits?.say(strings.keep.loadFailed, true);
		}}
	/>
	<LazyMount
		when={app.docsOpen}
		load={() => import('./DocsSheet.svelte')}
		props={{ app }}
		onfail={treeFailed}
	/>
	<LazyMount
		when={app.newPlanOpen}
		load={() => import('./app/NewPlanSheet.svelte')}
		props={{ app }}
		onfail={treeFailed}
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
	<LazyMount
		when={app.importAsk !== null}
		load={() => import('./import/ImportSheet.svelte')}
		props={{ app }}
		onfail={() => {
			app.importAsk = null;
			app.edits?.say(strings.keep.loadFailed, true);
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
		grid-template-columns: var(--size-sidebar) minmax(0, 1fr);
		grid-template-rows: auto auto minmax(0, 1fr);
		column-gap: var(--gap-panel);
		block-size: 100%;
		max-block-size: 100dvh;
		padding: 0 max(var(--gap-panel), env(safe-area-inset-right))
			max(var(--gap-panel), env(safe-area-inset-bottom))
			max(var(--gap-panel), env(safe-area-inset-left));
		background: var(--color-bg);
	}
	.app:not([data-layout='phone']) > :global(*) {
		grid-column: 2;
	}
	.app > :global([data-testid='side-bar']) {
		grid-area: 1 / 1 / -1;
	}
	.app[data-layout='phone'] {
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: auto auto auto minmax(0, 1fr) auto;
		padding: 0 max(10px, env(safe-area-inset-right)) 0 max(10px, env(safe-area-inset-left));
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
	.message {
		margin: 0;
		padding: var(--space-6) var(--gutter);
		color: var(--color-text-muted);
	}
	.message.error {
		color: var(--color-diagnostic-error);
	}
</style>
