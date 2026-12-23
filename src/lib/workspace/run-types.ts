// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The schedule runner's public types and constants (phase-1.md 6.8, 15.17; phase-2.md 6.9),
 * apart from the runner itself (schedule-runner.ts, which re-exports all of them) to keep that
 * file short. The timer defaults are in run-timers.ts, re-exported here.
 *
 * Contract for the edit dispatcher (phase-2.md 6.8, T13). These members are stable:
 * - Every published state describes the text as it is: `state.version` equals
 *   `workspace.snapshot().version` (the diagnostics are mapped to it at once, as for a
 *   keystroke). Only `indexVersion` (with `index` and `hints`) and the value checks lag, until the
 *   runner's idle tasks catch up. (After an error deriving them, reported, the previous view
 *   stays until the next change.)
 * - `ensureIndex()` returns an index of the workspace as it is now (`index.version` equals
 *   `workspace.snapshot().version`), built at once when `state.index` lags. It does not publish:
 *   `state` catches up in the runner's own idle tasks and reuses that index while the text is
 *   unchanged. Call it right before `applyIntent`. It throws when the index cannot be built (an
 *   error in the index code, never the text's fault); the dispatcher then refuses the intent.
 * - Origins 'intent', 'format', 'history' (an undo or redo) and 'file' (`Workspace.addFile`: one
 *   extra run, the request now holding the new file) post the schedule request in the
 *   change's own task and publish `pending: true` at once; the index and checks follow in idle
 *   tasks. 'typing' waits for `debounceMs` of quiet before it posts.
 * - A result is shown by one published state that holds its `latest` record and its engine
 *   diagnostics together.
 * - Settling an edit that produced workspace version `v`: the first state with
 *   `latest.workspaceVersion >= v` (a result: `result.ok` and the error ids tell whether it still
 *   schedules) or `failure.workspaceVersion >= v` (the run that covered it failed) settles it;
 *   when both hold, the one with the newer revision wins. `engine === 'failed'` (the engine gave
 *   up) settles every pending edit as failed.
 *
 * The schedule check of a commit (phase-4.md 6.5; T3 contract, T7 implements it with
 * engine-specialist): `ScheduleChecker` below, which `ScheduleRunner` extends (T7). So does
 * `OtherScheduler` (T7, phase-4.md 26): the two other sides of a merge, scheduled on the runner's
 * client in its revision sequence, for the "needs review" count.
 *
 * The last schedule of an unchanged plan (ADR-0015; phase-4.md 35.1, T28a contract, T28b
 * implements it): the start run may be answered by `ScheduleRunnerOptions.first` instead of the
 * engine, and its record is then `RunRecord.cached`. Contract notes (T28a), against 35.1:
 * - `RunRecord.timings` is null for a cached record (ADR-0015 #12), not only `RunnerState.timings`:
 *   nothing ran in this session, and the result's own `timings` are an earlier run's.
 * - The runner bounds the wait for `first` itself (`FIRST_WAIT_MS`, counted from the engine's
 *   `ready` since ADR-0015 #8 was amended, user 2026-12-17): the 500 ms must cover loading the
 *   cache chunk too, which the cache's own `lookup` timeout cannot see.
 * - 35.1's "once a newer run has been sent" is made exact: a miss is sent unless a newer revision
 *   was taken on the client meanwhile, which the client's rule needs (a revision above all before).
 * - While `first` is awaited the start run counts as open, as if sent: `pending` is true, and
 *   `checked` and `scheduleOther` wait for it.
 */
import type { EngineClient, EngineState } from '../../engine/client';
import type {
	EngineError,
	Revision,
	ScheduleRequest,
	ScheduleResult,
	Timings,
	WorkspacePath,
} from '../../engine/protocol';
import type { Finish } from '../schedule/finish';
import type { TjpDiagnostic } from '../tjp/diagnostics';
import type { EngineHints, SymbolIndex } from '../tjp/index';
import type { DiagnosticCounts, RunnerStatus } from './run-view';
import type { ZoneOffsets } from '../tjp/values';
import type { Workspace, WorkspaceSnapshot } from './workspace';

export type { ChangeOrigin } from './workspace';

export interface ScheduleRunner extends ScheduleChecker, OtherScheduler {
	/**
	 * The index of the workspace as it is now, derived at once if `state.index` lags (typing, or a
	 * change whose view is still being derived). Not published; see the module comment.
	 */
	ensureIndex(): SymbolIndex;
	/**
	 * 'typing': run after `debounceMs` of quiet; 'now': run at once. Workspace changes need no
	 * call (the runner subscribes); this is for a retry button and the like.
	 */
	changed(kind: 'typing' | 'now'): void;
	/**
	 * Shows another scenario of the results on screen and of those to come; null: the plan's own
	 * (finish.ts `ShownResult`, phase-5.md 5.5). Nothing runs again: a run has every active scenario.
	 */
	show(scenario: string | null): void;
	readonly state: RunnerState;
	/** Svelte store contract: `l` is called at once with the current state, then on changes. */
	subscribe(l: RunnerListener): () => void;
	/** Stops listening, cancels open runs and drops listeners. The client stays (not owned). */
	dispose(): void;
}

export interface RunTimings {
	/** The engine's own timings, measured in the worker. */
	readonly engine: Timings;
	/**
	 * From sending the request to its outcome on the main thread, or from the moment the engine
	 * became ready when it was still starting (or restarting) then: engine boot is not in it
	 * (the runtime reports `bootMs`). Waiting behind another run in the worker is.
	 */
	readonly roundTripMs: number;
	/**
	 * Main-thread time the runner spent from the outcome's arrival to the state that shows it:
	 * engine diagnostics, hints, and any index and checks it derived meanwhile.
	 */
	readonly processMs: number;
	/** The longest single task of that work; idle tasks keep it short (phase-2.md 6.9). */
	readonly longestTaskMs: number;
	/** From the outcome's arrival to the state that shows it, idle waits included. */
	readonly shownMs: number;
	/**
	 * Wall time (`Date.now()`, ms since the epoch) when the request went to the client: the engine
	 * cannot have read the clock before it (ADR-0015 #5, as amended: the last-schedule cache's
	 * `ranFrom`). The other timings come from `Timers.now`, which may not advance while the device
	 * sleeps.
	 */
	readonly sentAt: number;
}

export interface RunRecord {
	readonly revision: Revision;
	/** The version of the workspace snapshot that was sent. */
	readonly workspaceVersion: number;
	readonly result: ScheduleResult;
	/** False when a newer run was open as this one arrived. */
	readonly latest: boolean;
	/** Engine diagnostics in the texts that were sent; render `state.diagnostics` instead. */
	readonly diagnostics: readonly TjpDiagnostic[];
	/** Engine hints in the lines that were sent; `state.hints` has them mapped. */
	readonly hints: EngineHints;
	readonly finish: Finish | null;
	/** Null exactly when `cached`: no run of this session produced the result. */
	readonly timings: RunTimings | null;
	/**
	 * Shown from the last-schedule cache (`ScheduleRunnerOptions.first`), not run in this session
	 * (ADR-0015 #8). In every other way it is a record like any: the start run's `revision`, with
	 * `result.revision` set to it; `workspaceVersion` the snapshot whose request was answered;
	 * placed and derived as an engine result; `latest` false when a newer run was open as the answer
	 * arrived; and it answers `checked` (6.5). Its `timings` are null, so `RunnerState.timings` is
	 * null while it is `latest`. The result's own `timings` are those of the earlier run and are
	 * never shown. Absent on every record the engine sent in this session; the cache never writes a
	 * cached record (ADR-0015 #9).
	 */
	readonly cached?: true;
}

export interface RunnerFailure {
	readonly revision: Revision;
	/** The version of the workspace snapshot that run was sent with (settles edits, see above). */
	readonly workspaceVersion: number;
	readonly error: EngineError;
	/** From the start of its round trip (as `RunTimings.roundTripMs`) to the failure. */
	readonly roundTripMs: number;
}

export interface RunnerState {
	/**
	 * 'scheduling' while a run waits for the debounce or the engine, or its result for its turn
	 * to be shown; otherwise 'failed' when the newest run failed or the engine is gone, 'errors'
	 * when the latest result is not ok or an error is shown, 'ok', or 'idle' before the first
	 * result.
	 */
	readonly status: RunnerStatus;
	readonly engine: EngineState;
	readonly pending: boolean;
	/** The workspace version that `diagnostics` and `counts` describe: the current one. */
	readonly version: number;
	/** The workspace version that `index` and `hints` describe; at most `version`. */
	readonly indexVersion: number;
	readonly latest: RunRecord | null;
	/** The newest result with `ok: true`. */
	readonly lastGood: RunRecord | null;
	/** True when the newest outcome is not `lastGood` (ok false, or failed): dim it. */
	readonly outdated: boolean;
	/** Engine (mapped) and local diagnostics of the text at `version`, sorted by file and position. */
	readonly diagnostics: readonly TjpDiagnostic[];
	readonly counts: DiagnosticCounts;
	/** Engine hints in the lines of `indexVersion`. */
	readonly hints: EngineHints;
	/** The index of `indexVersion`, built with `hints`. */
	readonly index: SymbolIndex;
	/** `lastGood`'s finish date, with the delta against the good run before it. */
	readonly finish: Finish | null;
	/**
	 * The timings of the newest outcome: the latest result's, or null when a newer run failed
	 * (its round trip is `failure.roundTripMs`), so a failed run never shows an older run's times.
	 * Null too while `latest` is `cached` (ADR-0015 #10: the engine details say the schedule was
	 * reused); the first engine result after it brings them back.
	 */
	readonly timings: RunTimings | null;
	readonly failure: RunnerFailure | null;
}

export type RunnerListener = (s: RunnerState) => void;

/**
 * The runner's verdict on one snapshot (phase-4.md 6.5): what a commit may write.
 *
 * Contract notes (T3): 6.5 gives `{ version, snapshot, ok, errors }`. `record` is added because
 * the commit message summarizes the result (`SummarizeFn`, sync/types.ts), and `failure` because
 * a run can fail (crash, timeout) or the engine give up, and `checked` never rejects. `errors`
 * are `TjpDiagnostic`s (6.5 says `Diagnostic`, which the code does not have).
 */
export interface ScheduleCheck {
	/** The workspace version that was scheduled: at least the version asked for. */
	readonly version: number;
	/**
	 * Exactly the snapshot that was sent (`snapshot.version === version`); a commit writes its text.
	 * When the engine gave up before a run was sent, the workspace's snapshot at that moment.
	 */
	readonly snapshot: WorkspaceSnapshot;
	/** True when the result has `ok: true` and no engine diagnostic of severity 'error'. */
	readonly ok: boolean;
	/** The result's engine diagnostics of severity 'error', in `snapshot`'s text (not mapped). */
	readonly errors: readonly TjpDiagnostic[];
	/** The run's record; null when it failed. */
	readonly record: RunRecord | null;
	/** Why there is no result (the run failed, or the engine gave up); `ok` is false then. */
	readonly failure: EngineError | null;
}

export interface ScheduleChecker {
	/**
	 * The first result for `version` or a later one, with the snapshot it scheduled (6.5). When the
	 * runner already holds a result covering `version` (`latest.workspaceVersion >= version`), it
	 * resolves with that one at once. It sends no request of its own: the run that covers `version`
	 * is the runner's ordinary run (typing waits for its debounce), latest-wins unchanged
	 * (ADR-0002 #3). A failed run that covers `version`, or the engine giving up, resolves with
	 * `failure` (the runner does not retry by itself). Never rejects: resolves null when `signal`
	 * aborts or the runner is disposed first. Precondition: `version` is at most the workspace's.
	 */
	checked(version: number, signal?: AbortSignal): Promise<ScheduleCheck | null>;
}

/**
 * Text that is not the workspace's, scheduled on the runner's engine client (T7; phase-4.md 26):
 * the base and the remote side of a clean merge, whose engine messages the sync controller counts
 * against the merged text's (sync/check.ts). Only when the merged text has an error or a warning,
 * so an ordinary sync sends nothing of its own.
 *
 * Contract notes (T7): 6.5's "no other engine request" concerns what a commit writes, which is
 * still only the runner's own result for the workspace (`checked`); these runs are never shown
 * and never settle an edit. They keep the runner's order: one is sent only while the runner has
 * no run of its own open or waiting for its debounce, a workspace run that comes meanwhile
 * replaces it while it waits (latest-wins, ADR-0002 #3) and it is sent again afterwards, and one
 * in flight makes the workspace's next run wait for it. One at a time, oldest first.
 */
export interface OtherScheduler {
	/**
	 * The engine's result for `files` with `entry`; null when `signal` aborts, the run fails, the
	 * engine gives up or the runner is disposed. Never rejects.
	 */
	scheduleOther(
		files: Readonly<Record<WorkspacePath, string>>,
		entry: WorkspacePath,
		signal?: AbortSignal,
	): Promise<ScheduleResult | null>;
}

export interface Timers {
	setTimeout(fn: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
	/** Runs `fn` when the main thread is idle, at most `timeoutMs` later. */
	requestIdle(fn: () => void, timeoutMs: number): unknown;
	cancelIdle(handle: unknown): void;
	/** Milliseconds; for timings and for the length of an idle task's work. */
	now(): number;
}

export interface ScheduleRunnerOptions {
	workspace: Workspace;
	/** Used by this runner alone for schedules (schedule-runner.ts module comment). */
	client: EngineClient;
	/** Quiet time after typing before a run; default 300 ms. */
	debounceMs?: number;
	/**
	 * Defaults use the global timers at call time, so fake timers apply. `requestIdle` defaults to
	 * `requestIdleCallback`; where there is none (Safari), to a zero `setTimeout` after the next
	 * animation frame, or without frames (Node) to a zero `setTimeout`: one yield, since each idle
	 * task is already short.
	 */
	timers?: Partial<Timers>;
	/**
	 * Time-zone data for the symbol index (the engine's `createTimeZoneHost()` fits). Without it
	 * the index cannot check zone names or zone-dependent values (timing resolution against a
	 * zone's offset, aligned dates) and skips those checks as uncheckable; the app passes it.
	 */
	zones?: ZoneOffsets;
	/** Schedule the workspace at once when the runner starts; default true. */
	runAtStart?: boolean;
	/**
	 * An answer to the start run from somewhere other than the engine: the last-schedule cache
	 * (ADR-0015 #8; storage/schedule-cache.ts). `AppState`'s `#load` passes `Opening.cached` here
	 * and leaves `runAtStart` as it is.
	 *
	 * - **When.** Only the start run asks, and only once: never without `runAtStart`, never for a
	 *   later run. It is called while `createScheduleRunner` runs (the start run is posted in the
	 *   constructor), so it must not use the runner.
	 * - **The request.** The start run takes its revision from the client's sequence and builds its
	 *   request from its snapshot (`scheduleRequestOf`), as every run does. `first` gets exactly that
	 *   request, the one a miss sends. Only `files` and `entry` say which text it is.
	 * - **The answer.** A result for exactly that request's text, or null to send the request. A
	 *   rejection or a throw counts as null, and so does no answer within `FIRST_WAIT_MS` of the
	 *   engine being ready (the client's `ready()` settling, at once when it already is; the chunk
	 *   loading and the database opening included): no run could start before then, so the wait
	 *   costs nothing (user, 2026-12-17: WebKit's database open can take longer than 500 ms while
	 *   the engine boots). An answer after that is dropped; `first` bounds its own hang.
	 * - **While it waits** the start run is open as if it were sent: `pending` is true, nothing is
	 *   shown ("Starting engine…" or "Scheduling…"), `changed('now')` at the same version sends
	 *   nothing, and `scheduleOther` waits for it.
	 * - **A hit** settles the start run as an outcome `done` with `{ ...result, revision }`, never
	 *   going to the client: shown as an engine result is (placed in the snapshot whose request was
	 *   answered, mapped through the edits made since), recorded with `cached: true` and `timings`
	 *   null. `latest` is false when a newer run is open by then; an answer that arrives after a
	 *   newer result is ignored, as any older outcome is.
	 * - **A miss** sends the request to the client then, with the revision it already has, unless a
	 *   newer revision was taken on the client meanwhile (a change sent a newer run): the client
	 *   would refuse it, so the start run settles `superseded` and is never sent. The round trip of a
	 *   request sent after a miss starts when it is sent.
	 * - **Disposed** while it waits: the answer is dropped and nothing is sent.
	 */
	first?: (request: ScheduleRequest) => Promise<ScheduleResult | null>;
	/**
	 * How long one idle task may keep scanning files (default `SLICE_MS`); every other step ends
	 * its task. 0 takes one step per task (tests).
	 */
	sliceMs?: number;
}

export const DEFAULT_DEBOUNCE_MS = 300;
/**
 * The longest the start run waits for `ScheduleRunnerOptions.first` once the engine is ready,
 * before it sends its request (ADR-0015 #8: IndexedDB can hang in WebKit).
 */
export const FIRST_WAIT_MS = 500;
/**
 * A pause in typing that must pass before the index follows the text. Rebuilding it after every
 * keystroke put a 15 to 40 ms task between keystrokes on large plans (T21 audit).
 */
export const TYPING_PAUSE_MS = 150;
/** The index follows the text at least this often during typing that never pauses. */
export const MAX_TYPING_WAIT_MS = 1000;
/** The longest the runner's idle work then waits for an idle moment. */
export const IDLE_TIMEOUT_MS = 100;
/**
 * One idle task scans further files while it has run for less than this. Every other step (one
 * index link, the value checks, one result's diagnostics, an index of the sent text) has a task
 * of its own (phase-2.md 6.9).
 */
export const SLICE_MS = 8;

export { defaultTimers, measureTask, RUNNER_MEASURE } from './run-timers';
