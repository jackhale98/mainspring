// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The state of Text mode (phase-1.md 8.3) as Svelte 5 runes: which sample is open, the
 * workspace and the schedule runner that follow it, and the UI state around them (open file,
 * phone tab, drawers, outline collapse). These are not the Mycelium `store` module (14.8).
 *
 * Views never change the schedule. Typing goes through the editor's `workspaceDispatch` and the
 * format command; the runner watches the workspace and schedules by itself, so nothing here
 * calls `changed('now')` except the retry button. Outline and status are derived from the
 * runner's state: `run.index` for the tree (compare `run.indexVersion` with `run.version` for
 * lag), `run.diagnostics` for problems.
 *
 * Undo (phase-2.md 6.7, ADR-0008): each workspace gets one `WorkspaceHistory`, created right
 * after it. `history` (HistoryControls) follows it for the top bar; the editor's keys and the
 * window's keys call it too. After an undo or redo the changed range is revealed (an intent's is
 * selected; typing and format keep the selection the history restored), and a change that was not
 * typing in the open file is named in the editor's note ("Undone: set effort (plan.tjp)").
 *
 * Visual edits (phase-2.md 6.8): each workspace gets one `EditDispatcher` (`edits`), created after
 * the runner and the history. Views dispatch through it (its module comment is the contract);
 * `Toasts.svelte` draws its toasts. Its Android gate asks the editor (`editorKeys`, set by the
 * editor panel) whether CodeMirror holds a key in a file the edit changes.
 *
 * Selection (phase-2.md 6.10, selection.svelte.ts): `selection` holds what is selected and where
 * the selection came from. A view selects through `selectTask(key)` and `inspector.showLink`; the
 * editor reports its cursor through `cursorMoved`. A selection that came from a visual sets
 * `sourceMark`, which the editor panel shows (highlight, scroll, cursor if it has no focus); the
 * mark is made again when the index catches up with the text. A selection that came from the text
 * clears the mark and asks the Gantt to scroll the task's row into view. Following a rename and the
 * toast's "Show" in Visual mode (the source sheet) are here too.
 *
 * Plans kept in the browser (phase-4.md 7.1, 18.7; app-storage.ts is the contract this class
 * implements). Every plan that opens is stored and autosaved, except a sample, which opens unstored:
 * its first change stores a copy, "Tutorial (copy)", and the sample never changes. A plan made with
 * "New plan…" (`openNewPlan`, ADR-0013) is stored at once and listed as "Name (new)". On start the
 * last plan opens (`LAST_PLAN_KEY`) unless the address names a sample; its undo history is empty,
 * and the first undo says so. `planKey` is the plan part of the preference keys: a sample's id while
 * it is unstored, `ws:<id>` once stored (`openSerial` tells a plan that opened from a key that
 * changed, plan-follow.ts). One tab owns a stored plan (storage/lock.ts): a second tab shows it
 * read-only (`heldElsewhere`), and "Open here instead" takes it over, which makes the first tab
 * read-only (`readOnly`). Read-only, nothing edits: the edit dispatcher is closed and gone
 * (`edits` null), the history detached, the editor not editable, and the views offer no edit. The
 * keeping itself (what the sync status control shows, the plans listed, autosave, the lock, the keeper
 * chunk that a visit which only reads a sample never fetches, 12.1) is `keeping`
 * (keeping.svelte.ts). `dirty` is true while changes are only in this tab, which is when switching
 * plans or reloading asks first; `flush` stores what autosave holds before a reload the app starts.
 * Changes refused because another tab took the plan first stay on screen, read-only and dirty: the
 * notice says so and offers to copy the text, and "Open here instead" asks first (T4 re-check N1).
 * A stored plan that cannot be opened (the store or the keeper chunk failed, or it is damaged)
 * leaves the last-plan pointer alone: a sample opens meanwhile and the notice offers Retry. Opening
 * a folder or files, Save to… a folder and Export (T5) are plan-files.ts, a lazy chunk; "which
 * plan?" waits in `planQuestion` unless the caller asks it itself. GitHub and the sync controller
 * are T7, T8 and T15's: until then those members answer that nothing is available. The service
 * worker, install and persistence are `pwa` (lib/app/pwa.svelte.ts); the update's Reload asks first
 * only for what `reloadQuestion` names (ADR-0012 amendment).
 *
 * The editor packages are not imported here: `ensureEditor` loads them (editor-bundle.ts) when an
 * editor first mounts and then gives each workspace its editor support, so a Visual-first load
 * does not fetch them (phase-2.md 11.3).
 *
 * Keyword docs (ADR-0017): the full docs come from the engine build's static asset, which
 * `ensureEditor` starts loading once (editor-bundle.ts `engineDocsLoader`). The app never asks the
 * engine for them (`client.syntax()`), so the worker runs only schedules and "Engine: Ready" follows
 * the first result. A Visual-only session never fetches the docs.
 *
 * Over 400 lines: one class holds the app state and its derived views so the runes stay in one
 * reactive graph; splitting it would spread the effects that keep them in step.
 */
import { untrack } from 'svelte';
import type { Section } from '../inspector/sections';
import type { EditorView } from '@codemirror/view';
import { createTimeZoneHost } from '../../engine/timezone';
import { createEngineClient, type EngineClient } from '../../engine/client';
import type { EngineState } from '../../engine/client';
import type { EngineDocsLoader } from '../../engine/docs-asset';
import type {
	EngineVersions,
	ScheduleRequest,
	ScheduleResult,
	WorkspacePath,
} from '../../engine/protocol';
import { editorAnswers, strings } from '../strings';
import { hasCostText } from '../tjp/edit/costs-hook';
import type { FormatOutcome, HoverContent } from '../tjp/cm';
import { NEW_PLAN_ID, SAMPLES, type Sample, type SampleWorkspace } from '../workspace/samples';
import type { SampleId } from '../workspace/samples';
import { cleanPlanName, newPlanText, type NewPlanSpec } from '../tjp/new-plan';
import {
	createScheduleRunner,
	type RunnerState,
	type ScheduleRunner,
} from '../workspace/schedule-runner';
import type { OtherScheduler, ScheduleCheck, Timers } from '../workspace/run-types';
import { afterAndroidKey } from '../tjp/cm/android-key';
import { createHistory, type HistoryOutcome, type WorkspaceHistory } from '../workspace/history';
import { isBaselinesPath } from '../baselines/path';
import { notIncluded } from '../workspace/includes';
import { createWorkspace, type Workspace } from '../workspace/workspace';
import type { PickRole } from '../inspector/depends-picker';
import { currentRange } from '../inspector/range';
import type { Minutes } from '../../engine/protocol';
import type { ResourceId, SourceRange, SymbolIndex, TaskId } from '../tjp/index';
import { nextProblem } from './diagnostics-nav';
import { EditDispatcher, renamedBy } from './edits.svelte';
import { afterFirstPaint } from './edits-yield';
import { GanttFilterState } from './gantt-filter.svelte';
import { HealthState } from './health.svelte';
import { ScenarioState } from './scenarios.svelte';
import { HistoryControls } from './history-controls.svelte';
import { InspectorState } from './inspector.svelte';
import { bindHistoryKeys } from './history-keys';
import { buildOutline, EMPTY_OUTLINE, errorCounts, type OutlineNode } from './outline';
import { resourceAtCursor } from './resource-cursor';
import {
	linkPlace,
	originOf,
	placeOf,
	resourcePlace,
	SelectionState,
	taskAtCursor,
	type Place,
	type Selection,
	type SourceMark,
} from './selection.svelte';

export type { SourceMark };
import { needsPeopleOf, statusView, type StatusView } from './status';
import { browserStorage, LAST_PLAN_KEY, readPref, writePref } from './storage';
import { MARKER_KEY } from '../storage/marker';
import type { ListedStorage } from './storage';
import { BUILD } from '../app/build';
import { AppPwa } from '../app/pwa.svelte';
import { reloadQuestion, reloadQuestionText, type ReloadQuestion } from '../app/reload-question';
import type { LocalStore } from '../storage/store-types';
import { storageError, type WorkspaceId } from '../storage/types';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import type { SyncController, SyncOutcome } from '../sync/types';
import { planKey, type AppStorageState } from './app-storage';
import { Keeping } from './keeping.svelte';
import type { Acquire, MadeAt, Opening, Unstored, Where } from './plan-keeper';
import type { GitHubAsk } from './github-ask';
import type { ChoosePlan, LossyAsk, OpenFilesOptions, PlanAsk, PlanFilesHost } from './plan-files';
import type { GitHubOpen } from './plan-files-github';
import type { PastVersion } from './plan-versions';
import type { FolderLocation, GitHubLocation, Location } from '../storage/types';

/** `costs` and `reports` have no tab: the plan's menu opens them (and Settings the costs). */
export type PhoneTab = 'plan' | 'gantt' | 'work' | 'people' | 'text' | 'costs' | 'reports';
export type Phase = 'loading' | 'ready' | 'failed';

/** A request to put the cursor on a range of a file; `nonce` makes repeats distinct. */
export interface Reveal {
	readonly file: WorkspacePath;
	readonly from: number;
	readonly to: number;
	readonly nonce: number;
	/** Whether the editor takes the keyboard focus (not wanted when a touch keyboard would open). */
	readonly focus: boolean;
	/** False to scroll to the range and keep the selection (after an undo of typing). */
	readonly select?: boolean;
}

export type { KeepState } from './keeping.svelte';

/** What the shell (App.svelte) tells the app about the screen. */
export interface Shell {
	/** Whether an editor is on screen (Text or Split, or a phone's Text tab). */
	editorShown(): boolean;
	/** Brings the editor on screen, then reveals the range in it. */
	showInText(at: SourceRange): void;
	/** Shows a chart view: the Gantt, the heatmap or the calendar (a phone: the tab or segment). */
	showView?(view: 'gantt' | 'workload' | 'resources' | 'calendar' | 'costs' | 'reports'): void;
	/**
	 * A person was picked in the outline: a desktop on the Gantt, which cannot show one, goes to the
	 * Resources view; a view that follows the selected person (Workload, Calendar, Resources) stays.
	 */
	showPerson?(): void;
}

/**
 * A request to show a person at a time in the heatmap (the health panel's "Open in Workload", a
 * "Why here?" link to a person's cell). The heatmap takes it when it is on screen and has a model,
 * selects the cell and opens its details, and clears it; `serial` tells one request from the next.
 */
export interface PeopleGoto {
	readonly resource: ResourceId;
	readonly at: Minutes;
	readonly serial: number;
}

export interface AppStateOptions {
	client?: EngineClient;
	samples?: readonly Sample[];
	/** Sample id to open first; default the first sample. */
	initial?: string | null;
	/** The plan to open instead of the last one (its key): the one left for GitHub's sign-in page. */
	plan?: string | undefined;
	/** Asks before replacing edited work; default `window.confirm`. */
	confirm?: (message: string) => boolean;
	/** Where the undo and redo keys are bound outside the editor; default the window, null for none. */
	keyTarget?: EventTarget | null;
	/** The keyword docs loader; default the editor bundle's (`engineDocsLoader`), made by `ensureEditor`. */
	docs?: EngineDocsLoader;
	/** The runner's idle timers; set only by the end-to-end hook (`createIndexGate`), never in production. */
	idle?: Promise<Pick<Timers, 'requestIdle' | 'cancelIdle'>> | undefined;
	/** The plans in this browser; default the IndexedDB store (storage/local-store.ts). */
	store?: LocalStore;
	/** The owner lock of a stored plan; default Web Locks' (storage/lock.ts). */
	acquire?: Acquire;
	/** Where the last plan and the preferences are kept; default `localStorage`. */
	prefs?: ListedStorage | null;
	/** Loads the keeper chunk; default `import('./plan-keeper')` (tests hold it back or fail it). */
	keeper?: () => Promise<typeof import('./plan-keeper')>;
	/** Loads the plan-files chunk; default `import('./plan-files')` (tests hold it back or fail it). */
	files?: () => Promise<typeof import('./plan-files')>;
	/** The PWA's state (pwa.svelte.ts); default one for this build and `prefs`. */
	pwa?: AppPwa;
}

/** How long a format message stays in the toolbar. */
const NOTE_MS = 5000;

export class AppState implements AppStorageState {
	readonly client: EngineClient;
	readonly samples: readonly Sample[];

	/**
	 * The plan part of the open plan's preference keys (module comment): a sample's id while it is
	 * open unstored, `new` for a new plan the store did not take, `ws:<id>` for a stored plan.
	 */
	planKey = $state('');
	/** Grows each time a plan opens (another, or the same again), not when `planKey` alone changes. */
	openSerial = $state(0);
	/** The open plan was made with "New plan…" just now: it opens on the Gantt (ADR-0013). Not reactive. */
	fresh = false;
	/** The open plan's id in the store; null while it is not stored (a sample before its first change). */
	storedId = $state<WorkspaceId | null>(null);
	heldElsewhere = $state<WorkspaceId | null>(null);
	readOnly = $state(false);
	/** The past version that is open, over its plan (plan-versions.ts, T42): read only. */
	past = $state.raw<PastVersion | null>(null);
	/** Keeping plans in this browser (keeping.svelte.ts): the line, the plans, the notices. */
	readonly keeping: Keeping;
	/**
	 * The open plan's sync controller (T7, sync/types.ts): a stored plan this tab owns gets one once
	 * its lazy chunk is here (a folder's or GitHub's, or a browser-only one); null for a plan that is
	 * not stored, or read-only here.
	 */
	sync = $state.raw<SyncController | null>(null);
	#syncToken = 0;
	/** The service worker, install and persistence (lib/app/pwa.svelte.ts, T11). */
	readonly pwa: AppPwa;
	/**
	 * The conflict view is open: the update's Reload asks first (ADR-0012 amendment). The view (T16)
	 * is open exactly while `conflictOpen` is set, so this derives from it.
	 */
	get conflictViewOpen(): boolean {
		return this.conflictOpen;
	}
	/** Save to… calls writing files now (`saveTo`, `saveToFolder`): the update's Reload asks first. */
	#saving = $state(0);
	#label = $state('');
	/**
	 * When an edit last deleted the plan's last task (ms), or 0. The empty state that appears then
	 * takes the focus, which the deleted row held (EmptyState.svelte); a later one does not.
	 */
	emptiedAt = $state(0);
	/** The New plan sheet (NewPlanSheet.svelte). */
	newPlanOpen = $state(false);
	/** A phone's Settings sheet (components/storage/SettingsSheet.svelte, T17); open it with `openSettings`. */
	settingsOpen = $state(false);
	/**
	 * Settings, from the Sync panel, the app's details and the install hint: the panel, or a phone's
	 * sheet. `row` is the one to show opened there (a sheet has every one open).
	 */
	openSettings(row: Section | null = null): void {
		if (this.inspector.settingsPanel) {
			this.inspector.settingsRow = row;
			this.inspector.projectOpen = true;
		} else this.settingsOpen = true;
	}
	/**
	 * The GitHub sheet (components/storage/GitHubSheet.svelte, T15), open while this is set: Open from
	 * GitHub…, Save to GitHub… and Reconnect, which the sync controller asks for when a plan's sign-in is
	 * gone. `done` answers the asker; the sheet clears this when it closes.
	 */
	#githubAsk = $state.raw<GitHubAsk | null>(null);
	get githubAsk(): GitHubAsk | null {
		return this.#githubAsk;
	}
	/** An ask replaced before its sheet answered it is answered no, so that its asker is not left waiting. */
	set githubAsk(next: GitHubAsk | null) {
		const was = this.#githubAsk;
		this.#githubAsk = next;
		if (was && next && was !== next) was.done?.(false);
	}
	/**
	 * The Commit sheet (components/sync/CommitSheet.svelte, T14): opened by the Sync panel's Commit,
	 * by Ctrl or Cmd+S on a GitHub plan, and by T16's "Commit merge".
	 */
	commitOpen = $state(false);
	/**
	 * Ask for updates (components/updates/UpdatesSheet.svelte, ADR-0024): opened from the Work view, or with
	 * the answer someone sent back, as it stands in the address.
	 */
	updatesAsk = $state.raw<{ readonly reply: string | null } | null>(null);
	/** The commit message being typed while Reconnect is asked from the Commit sheet; it opens with it. */
	commitText: string | null = null;
	/**
	 * A question the Sync panel's one-tap accept got from the controller (files with bytes that are
	 * not UTF-8, 18.11): the Commit sheet it opens shows it first (T14 part two review M2).
	 */
	commitAsk = $state.raw<{
		readonly errors: readonly TjpDiagnostic[];
		readonly lossy: readonly string[];
	} | null>(null);
	/** The conflict view (components/sync/ConflictView.svelte, T16): the Sync panel and the Commit sheet ask for it. */
	conflictOpen = $state(false);
	phase = $state<Phase>('loading');
	loadError = $state<string | null>(null);
	workspace = $state.raw<Workspace | null>(null);
	run = $state.raw<RunnerState | null>(null);
	engine = $state<EngineState>('booting');
	activeFile = $state<WorkspacePath>('');
	phoneTab = $state<PhoneTab>('text');
	outlineOpen = $state(false);
	docsOpen = $state(false);
	/** Where the id the docs sheet is about is declared; null when it is there already, or on a keyword. */
	docsTarget = $state.raw<SourceRange | null>(null);
	/** The phone's History sheet (long-press on Undo, or the status card's History row). */
	historyOpen = $state(false);
	/**
	 * A phone shows messages that are not edits' toasts (a refused undo) in the compact strip; the
	 * shell sets it. Elsewhere they stay in the editor's note, as before.
	 */
	compactMessages = false;
	collapsed = $state.raw<ReadonlySet<string>>(new Set());
	/** What is selected, and where it came from (selection.svelte.ts). */
	readonly selection = new SelectionState((s) => this.#onSelection(s));
	/** The selection a visual made, as it is in the text; the editor panel shows it. */
	sourceMark = $state.raw<SourceMark | null>(null);
	/** Set by the shell; without one an editor is taken to be on screen. */
	shell: Shell | null = null;
	/** The newest format message, shown briefly. */
	note = $state<string | null>(null);
	reveal = $state.raw<Reveal | null>(null);
	/**
	 * True while the open plan has changes that are only in this tab (the store refused them or
	 * cannot be used), so switching plans or reloading asks first. Stored changes are not unkept.
	 */
	unkept = $state(false);
	/**
	 * The open plan has changes the provider does not have (6.7, T7): changes only in this tab
	 * (`unkept`), or what its sync controller has not sent (`SyncController.unsent`). Switching
	 * plans and reloading ask only about `unkept`: the rest is stored.
	 */
	get dirty(): boolean {
		return this.unkept || (this.sync?.unsent ?? false);
	}
	/** What the docs sheet shows: the documentation at the cursor when it was opened. */
	docsContent = $state.raw<HoverContent | null>(null);
	/** The editor view, set by the editor panel. Not reactive. */
	editor: EditorView | null = null;
	/** The editor's Android key guard (EditorController.keyHeld), set by the editor panel. */
	editorKeys: { keyHeld(paths: readonly WorkspacePath[]): boolean } | null = null;
	/** The open plan's edit dispatcher (edits.svelte.ts); null while a plan loads. */
	edits = $state.raw<EditDispatcher | null>(null);
	/** What the inspector shows and where (inspector.svelte.ts); the Gantt publishes its view here. */
	readonly inspector = new InspectorState(this.selection);
	/** The Gantt's filter by person and flag (gantt-filter.svelte.ts); another plan resets it. */
	readonly ganttFilter = new GanttFilterState();
	/** Plan health: the report, its settings and whether the panel is open (health.svelte.ts). */
	readonly health = new HealthState();
	/** Which scenario is on screen. */
	readonly scenarios = new ScenarioState(this);
	/** A request to show a person at a time in the heatmap (`PeopleGoto`); null when taken. */
	peopleGoto = $state.raw<PeopleGoto | null>(null);
	#gotoSerial = 0;
	/** Undo and redo for the top bar and the keys (module comment). */
	readonly history = new HistoryControls((o, quiet) => this.#onHistory(o, quiet));

	/**
	 * The plan's files: those the include graph reaches, entry first then in include order, and then
	 * the .tji files it does not reach (one "New file…" made whose include Undo took out, an unused file of a folder), in path
	 * order (.tji only: another .tjp file is another plan). Follows the include graph and the files added to the workspace (`#syncFiles`).
	 */
	files = $state.raw<readonly WorkspacePath[]>([]);
	/**
	 * The files of `files` that no include reaches, which the file switcher marks "Not included"
	 * (phase-4.md 21). Empty when the graph may miss an include (`notIncluded`: `uncertain`), so no
	 * file is marked wrongly. Computed once per workspace version.
	 */
	unlinked = $state.raw<ReadonlySet<WorkspacePath>>(new Set());
	#unlinkedAt = -1;
	/** The index; its identity changes only when the runner derives a new one. */
	readonly index = $derived(this.run?.index ?? null);
	readonly diagnostics = $derived(this.run?.diagnostics ?? []);
	/** The revision of the newest engine result; the editor pushes engine marks when it changes. */
	readonly engineRevision = $derived(this.run?.latest?.revision ?? null);
	readonly engineDiagnostics = $derived(this.diagnostics.filter((d) => d.source === 'engine'));
	readonly localDiagnostics = $derived(this.diagnostics.filter((d) => d.source !== 'engine'));
	readonly outline = $derived(
		this.index
			? buildOutline(this.index, (r) => {
					// The index lags the text: its ranges are read in the text now (ADR-0018 finding 6).
					const ws = this.workspace;
					const at = ws ? currentRange(ws, this.index?.version, r) : r;
					return ws?.snapshot().files.get(at.file)?.text.sliceString(at.from, at.to) ?? null;
				})
			: EMPTY_OUTLINE,
	);
	/** The selected task, when the plan waits only for somebody to do it (`needsPeopleOf`). */
	readonly needsPeople = $derived<string | null>(
		needsPeopleOf(this.run, this.selection.task) ? this.selection.task : null,
	);
	/** Error counts per outline node, for the badges; none for the size that waits for its people. */
	readonly errors = $derived(
		errorCounts(
			[...this.outline.tasks, ...this.outline.resources],
			this.needsPeople === null ? this.diagnostics : this.localDiagnostics,
		),
	);
	/** The engine's versions, once it has booted (the status strip shows them). */
	engineVersions = $state.raw<EngineVersions | null>(null);
	readonly status = $derived<StatusView | null>(
		this.run
			? statusView(this.run, undefined, this.engineVersions, this.needsPeople !== null)
			: null,
	);

	/** Intl-backed zone data for the index: zone names and zone-dependent value checks. */
	readonly #zones = createTimeZoneHost();
	/** The zone data, for a lazy view that reads dates in the plan's zone (it need not import its own). */
	get zones(): ReturnType<typeof createTimeZoneHost> {
		return this.#zones;
	}
	#runner: ScheduleRunner | null = null;
	#editorBundle: typeof import('./editor-bundle') | null = null;
	#editorLoading: Promise<void> | null = null;
	/** The keyword docs, from the editor bundle; null until `ensureEditor` has loaded it. */
	#docs: EngineDocsLoader | null = null;
	/** Counts `openDocs` calls, so a slow one does not open the sheet after a later one. */
	#docsTicket = 0;
	readonly #docsOption: EngineDocsLoader | null;
	readonly #idle: AppStateOptions['idle'];
	#history: WorkspaceHistory | null = null;
	readonly #offKeys: () => void;
	#unsubscribe: Array<() => void> = [];
	#current: { ws: Workspace; runner: ScheduleRunner } | null = null;
	#nonce = 0;
	#token = 0;
	/** The selection's mark has not been shown yet (its task is not in the index yet). */
	#scrollPending = false;
	#lastIndex: unknown = null;
	/** The selection the last `#onSelection` heard (to tell a move between one person's cells). */
	#selected: Selection = null;
	readonly #offEffects: () => void;
	#noteTimer: ReturnType<typeof setTimeout> | null = null;
	readonly #confirm: (message: string) => boolean;
	readonly #offClient: () => void;
	readonly #prefs: ListedStorage | null;
	/** The open plan was reopened and nothing has changed since: an empty undo says why. */
	#restored = false;
	/** How the open plan opened, and where it lives (plan-keeper.ts `Opening`, `Where`). */
	#opening: Opening | null = null;
	#where = $state.raw<Where>(HERE);
	/**
	 * "Which plan?" while a folder or opened files hold several (18.22): the question dialog
	 * (components/app/FilesQuestions.svelte, T15) asks it unless the caller passes `choose`.
	 * `answer(null)` cancels.
	 */
	planQuestion = $state.raw<PlanAsk | null>(null);
	/** The Microsoft Project file to import (components/import/ImportSheet.svelte, ADR-0027). */
	importAsk = $state.raw<File | null>(null);
	/**
	 * Save to… and Export write every file, so files that had bytes that are not UTF-8 are named
	 * first (18.11): the same dialog asks, and `answer(false)` leaves nothing written.
	 */
	lossyQuestion = $state.raw<LossyAsk | null>(null);
	/**
	 * The chunks behind Open folder, Save to… and Export (`warmFiles`): `ready` once both are here,
	 * `failed` when one could not load (the buttons then say so, and the next `warmFiles` tries again).
	 * The chooser and the Sync panel enable those buttons only when it is `ready`, so a tap never
	 * finds them cold.
	 */
	filesLoad = $state<'idle' | 'loading' | 'ready' | 'failed'>('idle');
	/** The chunks, once loaded: a picker or the share sheet is then called in the tap (`#files`). */
	#plansChunk: typeof import('./plan-files') | null = null;
	#exportChunk: typeof import('../storage/export-files') | null = null;
	readonly #loadFiles: () => Promise<typeof import('./plan-files')>;
	#warming: Promise<void> | null = null;

	constructor(opts: AppStateOptions = {}) {
		this.client = opts.client ?? createEngineClient();
		this.#loadFiles = opts.files ?? plans;
		this.samples = opts.samples ?? SAMPLES;
		this.#confirm = opts.confirm ?? ((m) => globalThis.confirm(m));
		this.#docsOption = opts.docs ?? null;
		this.#idle = opts.idle;
		this.#prefs = opts.prefs === undefined ? browserStorage() : opts.prefs;
		// Before anything is kept: whether plans were kept on an earlier visit decides the persistence request.
		this.pwa =
			opts.pwa ??
			new AppPwa({
				build: BUILD.id,
				prefs: this.#prefs,
				flush: () => this.flush(),
				// Asked again right before the update's reload: a save may have begun meanwhile. Not
				// the question the person confirmed a moment ago, though.
				ask: (answered) => {
					const q = this.reloadQuestion;
					return q === null || q === answered || this.#confirm(reloadQuestionText(q));
				},
			});
		this.keeping = new Keeping(
			{
				current: () => this.#current?.ws ?? null,
				key: () => this.planKey,
				readOnly: () => this.readOnly,
				stored: (id, key, label) => {
					this.planKey = key;
					this.storedId = id;
					this.#label = label;
					writePref(this.#prefs, LAST_PLAN_KEY, key);
					const c = this.#current;
					const u = this.#opening?.unstored;
					if (c) {
						this.#attachSync(c.ws, c.runner, id, u?.at?.location ?? HERE.location, {
							...(u?.at ? { sync: { base: u.at.base, queue: [], conflict: null } } : {}),
						});
					}
				},
				lost: () => this.#readOnlyNow(),
				dirty: (on) => (this.unkept = on),
			},
			{ prefs: this.#prefs, store: opts.store, acquire: opts.acquire, load: opts.keeper },
		);
		this.engine = this.client.state;
		this.#offClient = this.client.onState((s) => (this.engine = s));
		// Only the strip's text depends on it: a boot that fails shows no version, and says so elsewhere.
		this.client.ready().then(
			(v) => (this.engineVersions = v),
			() => undefined,
		);
		// The one reactive link: a moveTask in flight renames the task that is selected (6.10).
		this.#offEffects = $effect.root(() => {
			$effect(() => {
				const renames = this.edits?.pending.renames;
				if (renames && renames.size > 0) untrack(() => this.selection.followRenames(renames));
			});
		});
		const keys = opts.keyTarget === undefined ? (globalThis.window ?? null) : opts.keyTarget;
		this.#offKeys = keys ? bindHistoryKeys(keys, this.history) : () => undefined;
		// On start: the sample the address names, else the last plan (18.7), else the first sample.
		const asked = this.samples.find((s) => s.id === opts.initial) ?? null;
		const last = asked ? null : (opts.plan ?? readPref(this.#prefs, LAST_PLAN_KEY));
		const first = asked ?? this.samples.find((s) => s.id === last) ?? this.samples[0];
		if (last?.startsWith('ws:')) void this.#restore(last.slice(3), first);
		else if (first) void this.#load(sampleOpening(first));
		// Plans were kept here: were they cleared since (9.4)? (This lists them too.)
		if (readPref(this.#prefs, MARKER_KEY) === '1') this.keeping.check();
	}

	/** The open plan's name as the chooser and the phone's header show it. */
	get planLabel(): string {
		return this.#label;
	}

	/**
	 * Stores what autosave holds now; true when nothing is only in this tab. Every reload the app
	 * starts itself waits for it (`reloadPage`, the update's Reload).
	 */
	flush(): Promise<boolean> {
		return this.keeping.flush();
	}

	/**
	 * A reload the app starts (a retry that a failed chunk needs), or, with `to`, leaving for GitHub's
	 * sign-in page: stores first, asks if it would lose changes.
	 */
	async reloadPage(to?: string): Promise<boolean> {
		await this.flush();
		if (this.unkept && !this.#confirm(strings.update.confirmReload)) return false;
		if (to === undefined) globalThis.location.reload();
		else globalThis.location.assign(to);
		return true;
	}

	/** Opens another sample (unstored); asks first when changes are only in this tab. */
	async openSample(id: string): Promise<boolean> {
		const sample = this.samples.find((s) => s.id === id) ?? null;
		if (!sample || id === this.planKey || !(await this.#leave())) return false;
		return this.#load(sampleOpening(sample));
	}

	/**
	 * Opens a stored plan with its text (7.1); the undo history is empty. When another tab has it,
	 * it opens read-only, `heldElsewhere` is set and the result is false (app-storage.ts).
	 */
	async openStored(id: WorkspaceId, o: { readonly steal?: boolean } = {}): Promise<boolean> {
		if (id === this.storedId && !this.readOnly) return true;
		// "Open here instead" on changes this tab could not keep drops them: it asks first (N1).
		const ask = id === this.storedId ? strings.keep.confirmTake : strings.topBar.confirmSwitch;
		if (!(await this.#leave(ask))) return false;
		const token = ++this.#token;
		let failed = false;
		const found = await this.keeping
			.keeper()
			.then((k) => k.find(id, o.steal === true))
			.catch((e: unknown) => {
				failed = true;
				this.keeping.broken(e);
				return null;
			});
		const lock = found?.stored?.lock ?? null;
		// A damaged plan throws while it opens (no entry file): that is a failure too (M2).
		const ok =
			!!found &&
			token === this.#token &&
			(await this.#load(found).catch(() => ((failed = true), false)));
		if (!ok) lock?.release();
		else if (!lock) this.heldElsewhere = id;
		if (failed) this.keeping.unopened = id;
		return ok && lock !== null;
	}

	/**
	 * Opens a folder (Chromium; inside a user gesture) as a plan kept here with the folder as its
	 * location (plan-files.ts). `choose` asks which plan when it holds several; default the notice.
	 */
	openFolder(o: { readonly choose?: ChoosePlan } = {}): Promise<boolean> {
		return this.#files((m, h) => m.openFolder(h, o.choose), false);
	}

	/** Opens files or an imported folder as a browser-only plan (plan-files.ts). */
	openFiles(files: readonly File[], o?: OpenFilesOptions): Promise<boolean> {
		return this.#files((m, h) => m.openFiles(h, files, o), false);
	}

	/**
	 * Opens a repository folder as a plan kept here with GitHub as its location (plan-files-github.ts;
	 * T7). The sign-in and the repository pick are the GitHub sheet's (`githubAsk`, T15), which asks
	 * which plan itself (`choose`) and hears how it ended (`report`).
	 */
	openGitHub(
		loc: GitHubLocation,
		o: { readonly choose?: ChoosePlan; readonly report?: (r: GitHubOpen) => void } = {},
	): Promise<boolean> {
		return this.#files((m, h) => m.openGitHub(h, loc, o.choose, o.report), false);
	}

	/** Branches and past versions of a GitHub plan (plan-versions.ts, T42); rejects when it cannot load. */
	async versions<T>(
		f: (m: typeof import('./plan-versions'), h: PlanFilesHost) => Promise<T>,
	): Promise<T> {
		return f(await import('./plan-versions'), this.#filesHost());
	}

	/** Save to… a folder (plan-files.ts); GitHub is T8's. */
	saveTo(target: Location): Promise<SyncOutcome> {
		return this.#writing(() =>
			this.#files((m, h) => m.saveTo(h, target), {
				kind: 'failed',
				error: storageError('server', 'plan-files: chunk'),
			}),
		);
	}

	/** The folder picker for Save to… (inside a user gesture); null when closed or refused. */
	pickFolder(): Promise<FolderLocation | null> {
		return this.#files((m, h) => m.pickFolder(h), null);
	}

	/** Exports the plan's files: one `.tjp` or a `.zip`, shared on a phone or downloaded. */
	exportPlan(): Promise<void> {
		return this.#files((m, h) => m.exportPlan(h), undefined);
	}

	/**
	 * Save to… a folder, start to end (T15): the picker, inside the tap, then `saveTo`; what happened
	 * is said in the toasts' line (plan-files.ts `saveToFolder`). Null when the picker was closed.
	 */
	saveToFolder(): Promise<SyncOutcome | null> {
		return this.#writing(() => this.#files((m, h) => m.saveToFolder(h), null));
	}

	/** Counts a Save to… while it writes (`reloadQuestion`). */
	async #writing<T>(f: () => Promise<T>): Promise<T> {
		this.#saving++;
		try {
			return await f();
		} finally {
			this.#saving--;
		}
	}

	/**
	 * Why the update's Reload asks first, or null (ADR-0012 amendment; lib/app/pwa-update.ts): stored
	 * plans survive a reload, so only changes that are only in this tab, a save or commit in flight
	 * and an open conflict view ask. Read it after `flush()`.
	 */
	get reloadQuestion(): ReloadQuestion | null {
		return reloadQuestion({
			// Not `dirty`: unsent changes are stored and survive the reload (T7).
			unkept: this.unkept,
			saving: this.#saving > 0,
			sync: this.sync,
			conflictViewOpen: this.conflictViewOpen,
		});
	}

	/**
	 * Loads the chunks behind Open folder, Save to… and Export ahead of a tap: the chooser and the
	 * Sync panel call it when they open and enable those buttons once `filesLoad` is `ready`. A call
	 * then reaches the folder picker or the share sheet in the tap itself: both need a user gesture,
	 * and an `await` of a chunk before them may lose it. Never rejects; a failure is `filesLoad ===
	 * 'failed'`, and the next call tries again.
	 */
	warmFiles(): Promise<void> {
		if (this.filesLoad === 'ready') return Promise.resolve();
		if (this.#warming) return this.#warming;
		this.filesLoad = 'loading';
		this.#warming = Promise.all([this.#loadFiles(), import('../storage/export-files')]).then(
			([files, exporter]) => {
				this.#plansChunk = files;
				this.#exportChunk = exporter;
				this.filesLoad = 'ready';
				this.#warming = null;
			},
			() => {
				this.filesLoad = 'failed';
				this.#warming = null;
			},
		);
		return this.#warming;
	}

	/**
	 * The runner's check of the text as it is now (run-types.ts `ScheduleChecker`, phase-4.md 6.5):
	 * what a commit would write, with its result. Null while no plan is open.
	 */
	checkNow(): Promise<ScheduleCheck | null> {
		const c = this.#current;
		return c ? c.runner.checked(c.ws.snapshot().version) : Promise.resolve(null);
	}

	/** The schedule of a text that is not the open plan (run-types.ts `OtherScheduler`); null without one. */
	scheduleOther(
		...of: Parameters<OtherScheduler['scheduleOther']>
	): Promise<ScheduleResult | null> {
		return this.#current?.runner.scheduleOther(...of) ?? Promise.resolve(null);
	}

	/** Where the open plan lives (`Location`); T14's location line reads `sync.location` later. */
	get planLocation(): Location {
		return this.#where.location;
	}

	/**
	 * Runs `f` on the plan-files chunk. Loaded already (`warmFiles`): with no `await` before the picker,
	 * so that it is in the user's tap. A chunk that cannot load is said (a reload helps) and the call
	 * answers `fallback`, as a call that did nothing does.
	 */
	#files<T>(
		f: (m: typeof import('./plan-files'), h: PlanFilesHost) => Promise<T>,
		fallback: T,
	): Promise<T> {
		if (this.#plansChunk) return f(this.#plansChunk, this.#filesHost());
		return this.#loadFiles().then(
			(m) => f((this.#plansChunk = m), this.#filesHost()),
			() => {
				this.edits?.say(strings.keep.loadFailed, true);
				return fallback;
			},
		);
	}

	#filesHost(): PlanFilesHost {
		return {
			keeper: () => this.keeping.keeper(),
			leave: () => this.#leave(),
			make: (u, seed, at) => this.#make(u, seed, at),
			openStored: (id) => this.openStored(id),
			open: () => {
				const c = this.#current;
				return (
					c && {
						ws: c.ws,
						storedId: this.storedId,
						label: this.#label,
						where: this.#where,
						unstored: this.#opening?.unstored ?? null,
						readOnly: this.readOnly,
					}
				);
			},
			adopt: (ws, o) => this.#adopt(ws, o),
			flush: () => this.flush(),
			sync: () => this.sync,
			past: () => this.past,
			show: (past, entry) =>
				this.#load({
					key: planKey(past.of),
					label: past.label,
					load: () => Promise.resolve({ entry, files: Object.fromEntries(past.files) }),
					stored: null,
					unstored: null,
					past,
					where: { location: past.location, from: null, lossy: new Set() },
				}),
			lossy: (files, what) => this.#askLossy(files, what),
			exporter: () => this.#exportChunk,
			say: (m, sticky = false) => this.edits?.say(m, sticky),
			ask: (q) => (this.planQuestion = q),
			phone: coarsePointer,
			prefs: () => this.#prefs,
			key: () => this.planKey,
		};
	}

	/** Asks about lossy files through `lossyQuestion`; a question still open is answered no. */
	#askLossy(files: readonly string[], what: 'save' | 'export'): Promise<boolean> {
		this.lossyQuestion?.answer(false);
		return new Promise((resolve) => {
			this.lossyQuestion = {
				files,
				what,
				answer: (ok) => {
					this.lossyQuestion = null;
					resolve(ok);
				},
			};
		});
	}

	/** `ws`, still open, is kept as `o` from now on (Save to…): no reload, the history stays. */
	#adopt(ws: Workspace, o: Opening): boolean {
		if (this.#current?.ws !== ws || this.readOnly) {
			o.stored?.lock?.release();
			return false;
		}
		this.keeping.end();
		this.#opening = o;
		this.#where = o.where ?? HERE;
		this.planKey = o.key;
		this.storedId = o.stored?.id ?? null;
		this.#label = o.label;
		writePref(this.#prefs, LAST_PLAN_KEY, o.key);
		const runner = this.#current?.runner;
		this.keeping.opened(ws, o, runner);
		this.keeping.refresh();
		if (runner && o.stored?.lock) {
			this.#attachSync(ws, runner, o.stored.id, this.#where.location, o);
		}
		return true;
	}

	/**
	 * Gives the open plan its sync controller (T7), from its lazy chunk: browser-only.svelte.ts for a
	 * plan only in this browser, attach.ts (with the provider) for a folder or GitHub. A controller
	 * that arrives after the plan closed or went read-only is disposed.
	 */
	#attachSync(
		ws: Workspace,
		runner: ScheduleRunner,
		id: WorkspaceId,
		location: Location,
		o: Pick<Opening, 'sync'>,
	): void {
		this.#detachSync();
		const token = ++this.#syncToken;
		const live = () => token === this.#syncToken && this.#current?.ws === ws && !this.readOnly;
		const take = (c: SyncController) => {
			if (live()) this.sync = c;
			else c.dispose();
		};
		if (location.kind === 'browser' || !o.sync) {
			import('../sync/browser-only.svelte').then(
				(m) => live() && take(new m.BrowserOnlyController(() => this.keeping.keep)),
				() => undefined,
			);
			return;
		}
		const stored = o.sync;
		void Promise.all([import('../sync/attach'), this.keeping.keeper()])
			.then(([m, k]) =>
				live()
					? m.attachSync({
							id,
							location,
							workspace: ws,
							history: this.#history!,
							runner,
							store: k.store,
							// Bound to this plan: once it closed nothing of it is left to store (C1).
							flush: () => (this.#current?.ws === ws ? this.flush() : Promise.resolve(false)),
							stored,
							lossy: this.#where.lossy,
							zones: this.#zones,
							signIn: (a) => (this.githubAsk = a),
							prefs: this.#prefs,
						})
					: null,
			)
			.then((c) => c && take(c))
			.catch((e: unknown) => console.error('sync controller failed to load', e));
	}

	/**
	 * The plan's controller goes (another plan opens, the page is torn down, this tab lost the plan).
	 * What was asked of it goes too, so that a stale flag cannot open T16's conflict view or the
	 * Commit sheet on another plan later (T14 part two review M3). `keepCommit`: a tab that lost the
	 * plan keeps an open Commit sheet, which says so (L2); its Cancel closes it.
	 */
	#detachSync(keepCommit = false): void {
		this.#syncToken++;
		this.sync?.dispose();
		this.sync = null;
		this.conflictOpen = false;
		this.commitAsk = null;
		if (!keepCommit) this.commitOpen = false;
	}

	/**
	 * Opens the last plan. When it cannot be opened, `fallback` opens without becoming the last plan
	 * (the pointer stays, for the next start or the notice's Retry; module comment).
	 */
	async #restore(id: string, fallback: Sample | undefined): Promise<void> {
		if ((await this.openStored(id)) || this.heldElsewhere !== null || this.workspace) return;
		if (fallback) await this.#load({ ...sampleOpening(fallback), fallback: true });
	}

	/** Before another plan opens: stores what autosave holds, then asks (`ask`) if changes would be lost. */
	async #leave(ask: string = strings.topBar.confirmSwitch): Promise<boolean> {
		await this.flush();
		return !this.unkept || this.#confirm(ask);
	}

	/** Nothing edits the plan in this tab any more (module comment). */
	#readOnlyNow(): void {
		if (this.readOnly) return;
		this.keeping.stop();
		this.readOnly = true;
		this.#detachSync(true);
		this.edits?.dispose();
		this.edits = null;
		this.history.attach(null);
		this.#attachEditor();
	}

	/**
	 * Opens a new plan (the header only; `newPlanText`) in this tab with an empty history; asks
	 * first when the open plan was edited. Returns whether it opened. Inputs the sheet has not
	 * checked (`newPlanProblem`) make it return false.
	 */
	async openNewPlan(spec: NewPlanSpec): Promise<boolean> {
		let seed: SampleWorkspace;
		try {
			seed = newPlanText(spec);
		} catch {
			return false;
		}
		if (!(await this.#leave())) return false;
		const name = cleanPlanName(spec.name);
		return this.#make({ name, label: strings.newPlan.listed(name), from: { newPlan: true } }, seed);
	}

	/**
	 * Stores a new plan (at `at`, default this browser) and opens it; when the store fails it opens
	 * unstored, and its first change tries to store it again. A new plan opens on the Gantt.
	 */
	async #make(u: Unstored, seed: SampleWorkspace, at?: MadeAt): Promise<boolean> {
		const made = await this.keeping
			.keeper()
			.then((k) => k.create(u, seed, at))
			.catch((e: unknown) => void this.keeping.broken(e));
		return this.#load(
			made ?? {
				key: NEW_PLAN_ID,
				label: u.label,
				load: () => Promise.resolve(seed),
				stored: null,
				// A folder's location and base go with it, so its first save stores it there (M1).
				unstored: at ? { ...u, at } : u,
				fresh: 'newPlan' in u.from,
			},
		);
	}

	async #load(o: Opening): Promise<boolean> {
		const token = ++this.#token;
		this.phase = 'loading';
		this.loadError = null;
		this.planKey = o.key;
		this.#label = o.label;
		this.fresh = o.fresh === true;
		this.openSerial++;
		let seed: SampleWorkspace;
		try {
			seed = await o.load();
		} catch {
			if (token !== this.#token) return false;
			this.phase = 'failed';
			this.loadError = strings.topBar.loadFailed(o.label);
			return false;
		}
		if (token !== this.#token) return false;
		const idle = await this.#idle;
		if (token !== this.#token) return false;
		this.#teardown();
		// Editable again before the editor support is attached (#attachEditor reads it).
		this.heldElsewhere = null;
		this.readOnly = false;
		this.past = o.past ?? null;
		const ws = createWorkspace(seed);
		const runner = createScheduleRunner({
			workspace: ws,
			client: this.client,
			zones: this.#zones,
			...(idle && { timers: idle }),
			// The last schedule of this text, when the cache has it (ADR-0015 #8).
			...(o.cached && { first: o.cached }),
		});
		// First subscriber, so it sees every change in order (history.ts).
		this.#history = createHistory(ws);
		this.history.attach(this.#history);
		this.#runner = runner;
		this.scenarios.use(o.key, runner);
		this.edits = new EditDispatcher({
			workspace: ws,
			runner,
			history: this.#history,
			undo: () => this.history.undo(),
			keyHeld: (paths) => this.editorKeys?.keyHeld(paths) ?? false,
			reveal: (r) => this.#showPlace(r),
			storage: browserStorage(),
			zones: this.#zones,
			target: () => this.scenarios.target(),
			load: this.loadCosts,
			onEmptied: () => (this.emptiedAt = Date.now()),
		});
		this.#unsubscribe = [
			ws.subscribe((_snap, origin) => {
				this.#restored = false;
				// A file was added: no schedule run follows that alone, so the list is made here.
				if (origin === 'file') this.#syncFiles(ws);
				// The opening now: Save to… keeps the workspace under another (`#adopt`).
				this.keeping.changed(ws, this.#opening ?? o);
			}),
			runner.subscribe((s) => {
				this.run = s;
				this.#syncFiles(ws);
				if (s.index !== this.#lastIndex) {
					this.#lastIndex = s.index;
					this.#onIndex();
				}
			}),
		];
		this.unkept = false;
		this.collapsed = new Set();
		this.ganttFilter.clear();
		this.selection.clear();
		this.sourceMark = null;
		this.inspector.reset();
		this.#current = { ws, runner };
		this.#attachEditor();
		this.workspace = ws;
		// A new workspace counts its versions again: nothing computed for the last one holds.
		this.#unlinkedAt = -1;
		this.#syncFiles(ws);
		this.activeFile = seed.entry;
		this.reveal = null;
		const stored = o.stored;
		this.#opening = o;
		this.#where = o.where ?? whereOf(o.unstored);
		this.storedId = stored?.id ?? null;
		this.#restored = o.restored === true;
		// A fallback (the last plan could not be opened) does not become the last plan.
		if (o.key !== NEW_PLAN_ID && !o.fallback) writePref(this.#prefs, LAST_PLAN_KEY, o.key);
		this.keeping.opened(ws, o, runner);
		if (stored) this.keeping.refresh();
		if (o.past || (stored && !stored.lock)) this.#readOnlyNow();
		else if (stored) this.#attachSync(ws, runner, stored.id, this.#where.location, o);
		this.phase = 'ready';
		return true;
	}

	/**
	 * Loads the editor packages (once) and gives the open workspace its editor support. The editor
	 * panel calls this before it creates a view; a workspace opened later gets the support at once.
	 * Once the support is attached it starts loading the keyword docs (once; module comment).
	 */
	ensureEditor(): Promise<void> {
		this.#editorLoading ??= import('./editor-bundle').then((bundle) => {
			const docs = this.#docsOption ?? bundle.engineDocsLoader();
			this.#docs = docs;
			this.#editorBundle = bundle;
			this.#attachEditor();
			void docs.load();
		});
		return this.#editorLoading;
	}

	/**
	 * An index of the open workspace as it is now, for a check made before an edit ("New file…"
	 * asks the edit API whether an include would be written); null when no plan is open.
	 */
	ensureIndex(): SymbolIndex | null {
		return this.#current?.runner.ensureIndex() ?? null;
	}

	/** Whether the editor chunk has loaded and the open workspace has its support. */
	get editorReady(): boolean {
		return this.#editorBundle !== null;
	}

	#attachEditor(): void {
		const bundle = this.#editorBundle;
		const current = this.#current;
		const docs = this.#docs;
		if (!bundle || !current || !docs) return;
		const { ws, runner } = current;
		ws.attachEditor(
			bundle.editorSupport({
				docs,
				history: this.history,
				workspace: () => ws,
				index: () => runner.state.index ?? null,
				onFormat: (o) => this.#onFormat(o),
				onGoTo: (at) => this.goTo(at),
				readOnly: this.readOnly,
			}),
		);
	}

	/**
	 * Updates `files` and `unlinked` when the include graph or the set of files changed (the list
	 * keeps its identity otherwise). The not-included files are worked out once per workspace
	 * version, and the walk over every tree that decides whether the graph is certain is made only
	 * when there is such a file at all.
	 */
	#syncFiles(ws: Workspace | null): void {
		this.scenarios.follow(ws);
		const snap = ws?.snapshot() ?? null;
		const order = snap ? snap.includes.order : [];
		const reached = new Set(order);
		// A .tji nothing includes may be part of this plan; another .tjp file is another plan (reached
		// through the chooser's "which plan?"), so it is not listed.
		// Baselines have their own place (ADR-0026).
		const rest = snap
			? [...snap.files.keys()]
					.filter((p) => !reached.has(p) && p.endsWith('.tji') && !isBaselinesPath(p))
					.sort()
			: [];
		const list = [...order, ...rest];
		const same = list.length === this.files.length && list.every((p, i) => p === this.files[i]);
		if (!same) this.files = list;
		if (snap && snap.version !== this.#unlinkedAt) {
			this.#unlinkedAt = snap.version;
			const out = rest.length === 0 ? null : notIncluded(snap);
			const marked = out === null || out.uncertain ? [] : out.files.filter((p) => rest.includes(p));
			const now = this.unlinked;
			if (marked.length !== now.size || marked.some((p) => !now.has(p))) {
				this.unlinked = new Set(marked);
			}
		} else if (!snap) {
			this.#unlinkedAt = -1;
			if (this.unlinked.size > 0) this.unlinked = new Set();
		}
		if (this.files.length > 0 && !this.files.includes(this.activeFile) && this.activeFile !== '') {
			this.activeFile = this.files[0] ?? this.activeFile;
		}
	}

	#teardown(): void {
		// What autosave still holds is stored, then the lock is given up (plan-keeper.ts).
		this.#detachSync();
		this.keeping.end();
		this.#current = null;
		this.edits?.dispose();
		this.edits = null;
		for (const off of this.#unsubscribe) off();
		this.#unsubscribe = [];
		this.#runner?.dispose();
		this.#runner = null;
		this.history.attach(null);
		this.#history?.dispose();
		this.#history = null;
	}

	/** Shows another file of the plan in the editor. */
	openFile(path: WorkspacePath): void {
		if (this.files.includes(path)) this.activeFile = path;
	}

	/**
	 * Puts the cursor on a range of a file, opening the file and, unless `showText` is false, the
	 * Text panel on phones (module comment).
	 */
	revealRange(
		file: WorkspacePath,
		from: number,
		to: number,
		focus = true,
		showText = true,
		select = true,
	): void {
		this.openFile(file);
		if (showText) this.phoneTab = 'text';
		this.reveal = { file, from, to, nonce: ++this.#nonce, focus, select };
	}

	/** After an undo or redo: reveal what changed, and name it unless it was typing here. */
	#onHistory(o: HistoryOutcome, quiet = false): void {
		if (o.status !== 'done') {
			// A reopened plan has no history yet (7.1): its first undo says why nothing happens.
			// A read-only tab has no history to speak of.
			if (o.status === 'diverged' || (this.#restored && !this.readOnly)) {
				const say = strings.history[o.status === 'diverged' ? 'diverged' : 'reopened'];
				this.#showNote(say);
				if (this.compactMessages) this.edits?.say(say, true);
			}
			return;
		}
		const files = Object.keys(o.entry.applied.edit.changes);
		// A move (or a rename that sets the id) renames the task and its descendants: the selection
		// follows it back on undo and forward again on redo (`pending.renames` covers the edit only).
		const renamed = renamedBy(o.entry.applied.edit.intent);
		if (renamed) {
			const [from, next] = o.direction === 'undo' ? [renamed[1], renamed[0]] : renamed;
			this.selection.followRenames(new Map([[from, next]]));
		}
		const here = o.entry.kind === 'typing' && files.length === 1 && files[0] === this.activeFile;
		const r = o.reveal;
		// The keyboard focus stays where it is; a phone stays on its tab.
		if (r) this.revealRange(r.file, r.from, r.to, false, false, o.entry.kind === 'intent');
		if (here || quiet) return;
		const say = o.direction === 'undo' ? strings.history.undone : strings.history.redone;
		this.#showNote(say(o.entry.label, files.join(', ')));
	}

	/**
	 * The History sheet's "back to here": undoes `steps` entries as that many undos, after the
	 * Android gate (no file the steps change is held by a key), and says what came of it. The
	 * entries are checked again when the gate opens: if typing changed the top of the history
	 * meanwhile, nothing is undone.
	 */
	rewindHistory(steps: number): void {
		const asked = this.history.items().slice(0, steps);
		if (steps < 1 || asked.length < steps) return;
		const paths = [...new Set(asked.flatMap((i) => i.files))];
		afterAndroidKey(
			() => this.editorKeys?.keyHeld(paths) ?? false,
			() => {
				const now = this.history.items().slice(0, steps);
				if (now.length < steps || now.some((i, k) => i.id !== asked[k]?.id)) {
					this.edits?.say(strings.history.rewindChanged, true);
					return;
				}
				const r = this.history.rewind(steps);
				if (r.stopped === null) this.edits?.say(strings.history.rewound(r.undone));
				else this.edits?.say(strings.history.rewindStopped(r.undone, steps), true);
			},
		);
	}

	/** A range of the index's text in the text now: the index may be older than the text. */
	#declaration(r: SourceRange): { file: WorkspacePath; from: number; to: number } {
		const ws = this.workspace;
		const version = this.run?.indexVersion;
		return ws ? currentRange(ws, version, r) : r;
	}

	/** Shows a range of the plan (from the index) in the text, as the editor's reveal does. */
	showRange(r: SourceRange, focus = !coarsePointer()): void {
		const d = this.#declaration(r);
		this.revealRange(d.file, d.from, d.to, focus);
	}

	/** Selects an outline node's declaration. */
	revealNode(node: OutlineNode): void {
		const d = this.#declaration(node.at);
		if (node.kind === 'task') this.selection.selectTask(node.key.slice('task:'.length), 'visual');
		else if (node.id !== null) {
			// A person: selected, and on screen in a view that shows people (a click in the sidebar
			// used to only move the editor's cursor, out of sight in Visual mode).
			this.selection.selectResource(node.id, 'visual');
			this.shell?.showPerson?.();
		}
		// A touch keyboard would cover the editor: only a keyboard or mouse user gets the focus.
		this.revealRange(d.file, d.from, d.to, !coarsePointer());
		this.outlineOpen = false;
	}

	/**
	 * Selects a task from a visual, by its outline key (`task:app.code`): the Gantt, the outline or
	 * the inspector (the visual to text half of selection sync, phase-2.md 6.10). The editor then
	 * shows its source (`sourceMark`) without taking the keyboard focus, and a phone stays on its
	 * Gantt tab. A selected link goes away.
	 */
	selectTask(key: string): void {
		if (key.startsWith('task:')) this.selection.selectTask(key.slice('task:'.length), 'visual');
	}

	/**
	 * Shows `resource` at minute `at` in the Workload view: selects the person, switches the view and
	 * asks the heatmap to select the cell and open its details (`peopleGoto`).
	 */
	openInWorkload(resource: ResourceId, at: Minutes): void {
		this.selection.selectResource(resource, 'visual');
		this.shell?.showView?.('workload');
		this.peopleGoto = { resource, at, serial: ++this.#gotoSerial };
	}

	/** Shows a person's details, in the view of the people; from the keyboard (`focus`) they take the focus. */
	openPerson(resource: ResourceId, focus: boolean): void {
		this.shell?.showView?.('resources');
		this.selection.selectResource(resource, 'visual');
		if (focus) this.inspector.focus();
		else this.inspector.show();
	}

	/**
	 * What "Show in Gantt" does for a person's task (the heatmap's and the lanes' details, a health
	 * finding about a person): filters the chart to the person (gantt-filter.svelte.ts) when the
	 * filter would show the task, else drops a filter that would hide it; selects the task and shows
	 * the Gantt. The filter line over the task table names the person. The filter's rule is
	 * `tasksOfPerson`, a lazy chunk the Gantt fetches for the filter anyway. With no person (a
	 * group's cell, a link to a task, a finding's task) an active filter is left alone only when it
	 * shows the task: a selected task the chart hides is a selection nobody can see.
	 */
	async showInGantt(task: TaskId, person: ResourceId | null): Promise<void> {
		if (person !== null) {
			let shows = false;
			try {
				const { tasksOfPerson } = await import('../gantt/filter');
				shows = tasksOfPerson(this.run?.lastGood?.result ?? null, person).has(task);
			} catch {
				// The chunk could not be fetched: the task is shown without a filter.
			}
			if (shows) this.ganttFilter.showPerson(person);
			else this.ganttFilter.clear();
		} else if (await this.#filterHides(task)) {
			this.ganttFilter.clear();
		}
		this.selection.selectTask(task, 'visual');
		this.shell?.showView?.('gantt');
	}

	/** Whether the Gantt's filter, as it is now, would not show `task` (false: no filter, or unknown). */
	async #filterHides(task: TaskId): Promise<boolean> {
		const f = this.ganttFilter;
		if (!f.active) return false;
		try {
			const lib = await import('../gantt/filter');
			const result = this.run?.lastGood?.result ?? null;
			const index = this.index;
			const ws = this.workspace;
			const flags =
				f.flag !== null && index && ws
					? lib.taskFlags(
							{
								tasks: index.tasks,
								references: index.references,
								includes: ws.snapshot().includes,
							},
							result,
						)
					: new Map<string, ReadonlySet<string>>();
			const view = lib.applyFilter(this.outline.tasks, f.value, {
				flags,
				ofPerson: f.person === null ? new Set<string>() : lib.tasksOfPerson(result, f.person),
			});
			return view !== null && !view.matched.has(`task:${task}`);
		} catch {
			return false;
		}
	}

	/** Selects `task`, opens its details and asks them to show its "Why here?" (T18). */
	showWhy(task: TaskId): void {
		this.selection.selectTask(task, 'visual');
		this.inspector.askWhy(task, this.selection.serial);
	}

	/**
	 * Selects `task`, opens its details and opens the picker for a predecessor or a successor
	 * there (polish item 11; the contract is in lib/inspector/depends-picker.ts). For the Health
	 * panel's "Add predecessor…" and "Add successor…" fixes (`{ kind: 'pick' }`). Returns false,
	 * changing nothing, for a task that is unknown or text-only (its details have no links
	 * section); it does not reveal a row a collapsed container or the filter hides.
	 */
	openDependencyPicker(task: TaskId, role: PickRole): boolean {
		const sym = this.index?.tasks.get(task);
		if (!sym || sym.textOnly || sym.expandedOnly) return false;
		this.selection.selectTask(task, 'visual');
		this.inspector.askPick(task, role, this.selection.serial);
		return true;
	}

	/**
	 * The views show the empty state, with its Add task button (EmptyState.svelte), when the status
	 * says the plan is empty (empty-plan.ts), or, before the first result, when the text as it is
	 * declares no task and has no error. A plan whose tasks come from a macro, one that fails for
	 * another reason and one with a syntax error keep what they show.
	 */
	get emptyPlan(): boolean {
		if (this.phase !== 'ready') return false;
		const kind = this.status?.kind ?? null;
		if (kind === 'empty') return true;
		const run = this.run;
		if (!run || run.latest !== null || run.failure !== null) return false;
		return (
			run.indexVersion === run.version &&
			this.outline.tasks.length === 0 &&
			!this.localDiagnostics.some((d) => d.severity === 'error')
		);
	}

	/** The outline key of the selected task, or null (a link or nothing is selected). */
	get selectedTask(): string | null {
		return this.selection.taskKey;
	}

	/** The key of the row the keyboard focus returns to after the details: a link's successor's. */
	get selectedRow(): string | null {
		return this.selection.rowKey;
	}

	/**
	 * The editor's cursor is at `pos` of `file` (the user moved it or typed): selects the task
	 * there, from the text (text to visual). A cursor outside every task keeps the selection.
	 */
	cursorMoved(file: WorkspacePath, pos: number): void {
		const run = this.run;
		const ws = this.workspace;
		if (!run || !ws) return;
		const id: TaskId | null = taskAtCursor(run, ws, file, pos);
		if (id === null) {
			// A cursor inside a resource block selects that person (phase-3.md 6.7).
			const person = resourceAtCursor(run, ws, file, pos);
			if (person !== null) this.selection.selectResource(person, 'text');
			return;
		}
		if (!this.selection.selectTask(id, 'text')) return;
		this.#expandAround(id);
	}

	/** Opens the collapsed containers above a task, so that its row exists to be shown (6.10). */
	#expandAround(id: TaskId): void {
		const next = new Set(this.collapsed);
		let key = this.outline.byKey.get(`task:${id}`)?.parent ?? null;
		for (let n = 0; key !== null && n < 1000; n++) {
			next.delete(key);
			key = this.outline.byKey.get(key)?.parent ?? null;
		}
		if (next.size !== this.collapsed.size) this.collapsed = next;
	}

	/** The selection changed: show it in the editor (a visual's) or let the text's be (module comment). */
	#onSelection(s: Selection): void {
		const prev = this.#selected;
		this.#selected = s;
		// Moving between cells of one person: that person's declaration is already shown.
		if (s?.kind === 'cell' && prev?.kind === 'cell' && prev.resource === s.resource) return;
		this.#scrollPending = s !== null && originOf(s) === 'visual';
		this.#remark();
	}

	/** The index changed: show a visual's selection again at its place now, and follow the cursor. */
	#onIndex(): void {
		this.#remark();
		const ed = this.editor;
		// The cursor is the truth only while the user is in the editor and no visual selection is
		// being shown there (it would take the selection back from the visual that made it).
		const cur = this.selection.current;
		if (ed?.hasFocus && (cur === null || originOf(cur) !== 'visual') && this.#shows(ed)) {
			this.cursorMoved(this.activeFile, ed.state.selection.main.head);
		}
	}

	/**
	 * Whether the editor shows the open plan's file: not while another plan opens (its first
	 * result can come before the editor of the plan that closed is gone), when the cursor of the old
	 * text would be read in the new one. Switching plans without a question (they are kept) made
	 * that possible with the old editor still focused.
	 */
	#shows(ed: EditorView): boolean {
		const ws = this.#current?.ws;
		return (
			!!ws &&
			ws === this.workspace &&
			ws.snapshot().files.has(this.activeFile) &&
			ws.state(this.activeFile).doc === ed.state.doc
		);
	}

	/** Where a selection's source is in the text now. */
	#placeOf(s: NonNullable<Selection>): Place | null {
		const run = this.run;
		const ws = this.workspace;
		if (!run || !ws) return null;
		if (s.kind === 'link') return linkPlace(run, ws, s);
		// A person, and the person of a cell, show their declaration; days have no place in the text.
		if (s.kind === 'resource') return resourcePlace(run, ws, s.id);
		if (s.kind === 'cell') return resourcePlace(run, ws, s.resource);
		if (s.kind === 'days') return null;
		const place = placeOf(run, ws, s.id);
		if (place) return place;
		// A declaration the index could not name (text only): the outline has its place.
		const node = this.outline.byKey.get(`task:${s.id}`);
		if (!node) return null;
		const at = this.#declaration(node.at);
		return { block: this.#declaration(node.block), at };
	}

	/** Makes `sourceMark` from a visual's selection (null for the text's, or when nothing places it). */
	#remark(): void {
		const s = this.selection.current;
		const place = s !== null && originOf(s) === 'visual' ? this.#placeOf(s) : null;
		const prev = this.sourceMark;
		if (!place) {
			if (prev !== null) this.sourceMark = null;
			return;
		}
		const scroll = this.#scrollPending;
		this.#scrollPending = false;
		const { block, at } = place;
		const same =
			prev !== null && prev.file === block.file && prev.from === block.from && prev.to === block.to;
		if (!scroll && same) return;
		// Another file is shown only when the user is not typing in the editor.
		// A person's declaration is not worth switching the editor's file while no editor is on screen.
		const quiet =
			(s?.kind === 'resource' || s?.kind === 'cell') && this.shell?.editorShown() === false;
		if (scroll && !this.editor?.hasFocus && !quiet) this.openFile(block.file);
		this.sourceMark = {
			file: block.file,
			from: block.from,
			to: block.to,
			scroll,
			cursor: { from: at.from, to: at.to },
		};
	}

	/**
	 * A toast's "Show" (phase-2.md 11.2): the place in the text where the editor is on screen, else
	 * the source sheet of the task there (Visual mode), else the editor after all.
	 */
	#showPlace(r: SourceRange): void {
		if (this.shell?.editorShown() ?? true) {
			this.revealRange(r.file, r.from, r.to, !coarsePointer());
			return;
		}
		const run = this.run;
		const ws = this.workspace;
		const id = run && ws ? taskAtCursor(run, ws, r.file, r.from) : null;
		if (id !== null) this.inspector.source = id;
		else if (this.shell) this.shell.showInText(r);
		else this.revealRange(r.file, r.from, r.to, !coarsePointer());
	}

	#costs: Promise<unknown> | null = null;
	/**
	 * The handlers of costs (ADR-0030), for a plan whose text says something of costs: before its first edit,
	 * and at the first touch or key, so that they are there when a task is moved. Null for any other plan.
	 */
	readonly loadCosts = (): Promise<unknown> | null => {
		if (this.#costs) return this.#costs;
		const s = this.#runner?.state;
		if (!s?.lastGood?.result.costs && !(s?.index && hasCostText(s.index))) return null;
		return (this.#costs = import('../tjp/edit/costs').catch(() => (this.#costs = null)));
	};

	toggleNode(key: string): void {
		const next = new Set(this.collapsed);
		if (!next.delete(key)) next.add(key);
		this.collapsed = next;
	}

	/** Jumps to the next error or warning in any file; false when none has a place. */
	goToNextProblem(): boolean {
		const run = this.run;
		if (!run) return false;
		const head = this.editor?.state.selection.main.head ?? 0;
		const hit = nextProblem(run.diagnostics, this.files, { file: this.activeFile, pos: head });
		if (!hit || hit.file === null) return false;
		this.revealRange(hit.file, hit.from, hit.to);
		return true;
	}

	/**
	 * Opens the docs sheet for the keyword or id at the cursor (hover does not exist on touch).
	 * Before the keyword docs are in it waits for them at most 300 ms, as hover does (ADR-0017,
	 * tjp/cm/docs-wait.ts), then shows the table's summary if they have not come. Only the latest
	 * call opens the sheet.
	 */
	async openDocs(): Promise<void> {
		const bundle = this.#editorBundle;
		const editor = this.editor;
		if (!editor || !bundle) return;
		const ticket = ++this.#docsTicket;
		const content = await bundle.docsAtCursorWithin(editor.state);
		// A later call won, or the editor went away meanwhile (Visual mode, another plan).
		if (ticket !== this.#docsTicket || this.editor !== editor) return;
		this.docsContent = content;
		const at = bundle.definitionAtCursor(editor.state);
		const head = editor.state.selection.main.head;
		const here = at?.file === this.activeFile && at.from <= head && head <= at.to;
		this.docsTarget = here ? null : at;
		this.docsOpen = true;
	}

	/** Goes to a definition the editor found (tjp/cm/definition.ts); null: says there is none here. */
	goTo(at: SourceRange | null): void {
		if (at) this.revealRange(at.file, at.from, at.to, !coarsePointer());
		else this.#tell(editorAnswers.noDefinition);
	}

	/** Runs the scheduler again after a failure. */
	retry(): void {
		this.#runner?.changed('now');
	}

	#onFormat(outcome: FormatOutcome): void {
		const f = editorAnswers.format;
		this.#tell(
			outcome.status === 'formatted'
				? f.formatted
				: outcome.status === 'unchanged'
					? f.unchanged
					: outcome.reason === 'stale'
						? f.stale
						: f.refused,
		);
	}

	/** Says it where this layout shows messages: a phone's toolbar has no room for the editor's note. */
	#tell(text: string): void {
		if (this.compactMessages && this.edits) this.edits.say(text, true);
		else this.#showNote(text);
	}

	#showNote(text: string): void {
		this.note = text;
		if (this.#noteTimer !== null) clearTimeout(this.#noteTimer);
		this.#noteTimer = setTimeout(() => (this.note = null), NOTE_MS);
	}

	dispose(): void {
		this.#token++;
		this.#teardown();
		this.health.dispose();
		this.pwa.dispose();
		this.#offKeys();
		this.#offEffects();
		this.#offClient();
		if (this.#noteTimer !== null) clearTimeout(this.#noteTimer);
		this.client.dispose();
	}
}

/**
 * A sample opens unstored; its first change stores "Label (copy)" (18.7). A built-in sample's
 * start run asks the last-schedule cache first (ADR-0015 #2), through its lazy chunk.
 */
function sampleOpening(sample: Sample): Opening {
	const label = strings.keep.copy(sample.label);
	const id = sample.id;
	return {
		key: id,
		label: sample.label,
		load: () => sample.load(),
		stored: null,
		unstored: { name: label, label, from: { sample: id as SampleId } },
		...(id !== NEW_PLAN_ID && {
			// Its chunk loads after the first contentful paint, never before (phase-4.md 35 A10).
			// `globalThis` is the timers; `import(…).then((m) => m.…)` lets the bundler drop the
			// chunk's unused exports.
			cached: (r: ScheduleRequest) =>
				afterFirstPaint(globalThis).then(() =>
					import('../storage/schedule-cache').then((m) =>
						m.scheduleCache().lookup(`sample:${id}`, r),
					),
				),
		}),
	};
}

/** Opening files and folders, Save to… and Export: a lazy chunk (plan-files.ts, 12.1). */
const plans = () => import('./plan-files');

/** A plan only in this browser, from nothing known, with no file that was not UTF-8. */
const HERE: Where = { location: { kind: 'browser' }, from: null, lossy: new Set() };

/** Where a plan opened unstored lives, with the files it was opened with that were lossy (M1). */
function whereOf(u: Unstored | null): Where {
	if (!u) return HERE;
	const lossy = new Set(u.at?.base.lossy);
	if ('opened' in u.from) for (const p of u.from.lossy ?? []) lossy.add(p);
	return { location: u.at?.location ?? HERE.location, from: u.from, lossy };
}

/** A touch screen: the editor does not take the focus (a touch keyboard would cover it). */
function coarsePointer(): boolean {
	return globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;
}
