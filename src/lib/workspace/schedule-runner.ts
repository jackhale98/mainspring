// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The schedule runner (phase-1.md 6.8, phase-2.md 6.9): keeps the engine's view of the plan up to
 * date while the text changes, and publishes what the status strip, the outline, the Gantt and
 * the lint layer show. The contract the edit dispatcher builds on is in run-types.ts. (About 560
 * lines: one class owns the runner's private state, which the checks and the start run's answer
 * from the cache read too; the derive steps are in run-derive.ts, the checks in run-check.ts, the
 * view in run-view.ts, the types in run-types.ts and the timers in run-timers.ts.)
 *
 * Runs
 * - The runner subscribes to the workspace (15.7). A change with origin 'typing' waits for
 *   `debounceMs` (300) of quiet. 'intent', 'format', 'history' (an undo or redo) and 'file'
 *   (`Workspace.addFile`, one extra run with the new file in the request) post the
 *   request in the change's own task, before anything is derived: it needs only the text. So
 *   does the start (`runAtStart`), and `changed('now')` (a retry button).
 * - Each run sends the full workspace text (`scheduleRequestOf`, never `options.now`) with a new
 *   revision, and keeps the snapshot it sent until the outcome. The runner must be the only
 *   caller of `schedule` on its client: revisions count up per client (shared by runners on the
 *   same client, one after another), and another caller's revisions make `schedule` reject. A
 *   run is not sent again while one for the same workspace version is still open.
 * - Latest-wins is the engine client's: a run waiting behind another is replaced by a newer one
 *   ('superseded'); a finished run with a newer one open arrives with `latest: false` and still
 *   updates everything shown, while the status stays 'scheduling'. Outcomes older than a result
 *   already received are ignored.
 * - The start run may be answered by `first` (the last-schedule cache, ADR-0015 #8; run-types.ts
 *   `ScheduleRunnerOptions.first`): it asks once, with the request it would send, and waits while
 *   the engine boots and at most `FIRST_WAIT_MS` after it is ready (user, 2026-12-17). A hit is
 *   settled as the engine's outcome `done` would be and recorded `cached`; a miss sends the
 *   request then, or settles `superseded` when a newer run was sent meanwhile (its revision is
 *   above the start run's).
 *
 * Results
 * - A result is shown in an idle task, in one published state with its engine diagnostics:
 *   placed in the snapshot that was sent, mapped through the edits made since (stale until the
 *   next result) and merged with the local diagnostics of the current text. The index follows
 *   with the result's hints, mapped the same way: a line touched since the run has no hint.
 * - `ok: false` keeps `lastGood` (and its finish date) from the previous good run; `outdated`
 *   tells the status strip to dim them. A failed run (crash, timeout, bridge error) leaves every
 *   result in place and sets `failure`; the client restarts its worker, and the next change
 *   runs again (the runner does not retry by itself: the same text would fail the same way).
 * - The runner never schedules anything itself: finish dates and hints are read from results.
 *
 * Checks (phase-4.md 6.5, 26; T7; run-check.ts)
 * - `checked(version)` answers with the first record (or failure) that covers `version`, with the
 *   snapshot that run sent: what a commit writes. It sends nothing of its own.
 * - `scheduleOther` sends a text that is not the workspace's (a merge's base or remote side) only
 *   while the runner has no run of its own open or waiting; it never touches what is shown.
 *
 * Derived state (run-derive.ts, run-view.ts)
 * - Every change, typed or not, updates engine diagnostic positions and syntax diagnostics at
 *   once (`quickView`), so every state describes the text as it is. Everything else is derived
 *   in idle tasks (`requestIdle`, at most `IDLE_TIMEOUT_MS` later), one step per task, so that no
 *   task handles a whole result or a whole index (6.9): show a waiting result, scan a changed
 *   file, link the index, check values. Only file scans are chained, while `sliceMs` lasts.
 *   Each step that changes what is shown is published, so the listeners' work lands in a task
 *   of its own too.
 * - The steps that follow the text wait while typing goes on: until `TYPING_PAUSE_MS` without a
 *   keystroke, or `MAX_TYPING_WAIT_MS` after the first keystroke of a burst that never pauses,
 *   so in ordinary typing they fall in a pause. Until then `indexVersion` is behind `version`.
 *   An intent, format or history change ends the wait; showing a result never waits.
 * - `ensureIndex()` derives the index now when it lags, without publishing (run-types.ts).
 * - An exception while deriving keeps the previous view and is rethrown asynchronously, so it
 *   never breaks `Workspace.commit` or other subscribers; listener exceptions are handled the
 *   same way, after every listener has run.
 * - `subscribe` follows the Svelte store contract: the listener is called at once and on every
 *   change; a state equal to the last one published is not published again.
 */
import type { EngineClient, EngineState, ScheduleOutcome } from '../../engine/client';
import type {
	Revision,
	ScheduleRequest,
	ScheduleResult,
	WorkspacePath,
} from '../../engine/protocol';
import { report } from '../report';
import { finishOf, showing } from '../schedule/finish';
import type { SymbolIndex } from '../tjp/index';
import { answer, Checks, GAVE_UP, Others, type Held } from './run-check';
import { Deriver, type Sent, type Shown } from './run-derive';
import {
	DEFAULT_DEBOUNCE_MS,
	defaultTimers,
	FIRST_WAIT_MS,
	IDLE_TIMEOUT_MS,
	MAX_TYPING_WAIT_MS,
	measureTask,
	SLICE_MS,
	TYPING_PAUSE_MS,
	type RunnerFailure,
	type RunnerListener,
	type RunnerState,
	type RunRecord,
	type ScheduleCheck,
	type ScheduleRunner,
	type ScheduleRunnerOptions,
	type Timers,
} from './run-types';
import { runnerStatus } from './run-view';
import {
	scheduleRequestOf,
	type ChangeOrigin,
	type Workspace,
	type WorkspaceSnapshot,
} from './workspace';

export type { DiagnosticCounts, RunnerStatus } from './run-view';
export * from './run-types';

/** The last revision used per client: revisions must increase per client (protocol). */
const lastRevision = new WeakMap<EngineClient, Revision>();

function nextRevision(client: EngineClient): Revision {
	const revision = (lastRevision.get(client) ?? 0) + 1;
	lastRevision.set(client, revision);
	return revision;
}

export function createScheduleRunner(o: ScheduleRunnerOptions): ScheduleRunner {
	return new Runner(o);
}

/** A timer or idle handle; `armed` because a handle may be any value, 0 included. */
interface Slot {
	armed: boolean;
	handle: unknown;
}

class Runner implements ScheduleRunner {
	readonly #ws: Workspace;
	readonly #client: EngineClient;
	readonly #debounceMs: number;
	readonly #sliceMs: number;
	readonly #timers: Timers;
	readonly #debounceSlot: Slot = { armed: false, handle: null };
	readonly #workSlot: Slot = { armed: false, handle: null };
	/** Armed while typing goes on: until `TYPING_PAUSE_MS` after the last keystroke. */
	readonly #pauseSlot: Slot = { armed: false, handle: null };
	/** Caps the pause: set at the first keystroke of a burst, cleared when the index catches up. */
	readonly #capSlot: Slot = { armed: false, handle: null };
	#capPassed = false;
	readonly #open = new Map<Revision, Sent>();
	/** The last answer, with what was asked. */
	#answered: { readonly request: ScheduleRequest; readonly result: ScheduleResult } | null = null;
	/** Newest revision whose result arrived. */
	#received: Revision = 0;
	#latest: RunRecord | null = null;
	#lastGood: RunRecord | null = null;
	#scenario: string | null = null;
	#failure: RunnerFailure | null = null;
	/** The snapshots `#latest` and `#failure` scheduled (what `checked` answers with). */
	#latestSnap: WorkspaceSnapshot | null = null;
	#failureSnap: WorkspaceSnapshot | null = null;
	readonly #checks = new Checks();
	readonly #others: Others;
	readonly #derive: Deriver;
	#engine: EngineState;
	/** When the engine last became ready; null while it starts. Round trips start no earlier. */
	#readyAt: number | null;
	#state: RunnerState;
	readonly #listeners = new Set<RunnerListener>();
	readonly #unsubscribe: Array<() => void> = [];
	#depth = 0;
	#disposed = false;

	constructor(o: ScheduleRunnerOptions) {
		this.#ws = o.workspace;
		this.#client = o.client;
		this.#debounceMs = o.debounceMs ?? DEFAULT_DEBOUNCE_MS;
		this.#sliceMs = o.sliceMs ?? SLICE_MS;
		this.#timers = defaultTimers(o.timers ?? {});
		this.#others = new Others(
			o.client,
			() => nextRevision(o.client),
			() => !this.#disposed && this.#open.size === 0 && !this.#debounceSlot.armed,
		);
		// The request first: the first schedule does not wait for the first index.
		if (o.runAtStart ?? true) this.#runNow(o.first);
		this.#derive = new Deriver(this.#ws, o.zones, () => this.#timers.now());
		this.#engine = o.client.state;
		this.#readyAt = this.#engine === 'booting' ? null : -Infinity;
		this.#state = this.#compose();
		this.#unsubscribe.push(
			this.#ws.subscribe((_snap, origin) => this.#onChange(origin)),
			this.#client.onState((s) => this.#batch(() => this.#onEngine(s))),
		);
	}

	get state(): RunnerState {
		return this.#state;
	}

	ensureIndex(): SymbolIndex {
		return this.#derive.ensureIndex();
	}

	checked(version: number, signal?: AbortSignal): Promise<ScheduleCheck | null> {
		if (this.#disposed) return Promise.resolve(null);
		return this.#checks.wait(version, answer(this.#held(), version), signal);
	}

	scheduleOther(
		files: Readonly<Record<WorkspacePath, string>>,
		entry: WorkspacePath,
		signal?: AbortSignal,
	): Promise<ScheduleResult | null> {
		if (this.#disposed) return Promise.resolve(null);
		const p = this.#others.add(files, entry, signal);
		this.#pumpOthers();
		return p;
	}

	#held(): Held {
		const latest = this.#latest;
		const failure = this.#failure;
		return {
			record: latest && this.#latestSnap ? { r: latest, snapshot: this.#latestSnap } : null,
			failure:
				failure && this.#failureSnap
					? { revision: failure.revision, snapshot: this.#failureSnap, error: failure.error }
					: null,
			gaveUp: this.#engine === 'failed' ? { snapshot: this.#ws.snapshot(), error: GAVE_UP } : null,
		};
	}

	/** Others are sent only while nothing of the runner's own is open or waiting (run-types.ts). */
	#pumpOthers(): void {
		this.#others.pump();
	}

	changed(kind: 'typing' | 'now'): void {
		if (this.#disposed) return;
		this.#batch(() => (kind === 'typing' ? this.#debounce() : this.#runNow()));
	}

	subscribe(l: RunnerListener): () => void {
		this.#listeners.add(l);
		l(this.#state);
		return () => {
			this.#listeners.delete(l);
		};
	}

	dispose(): void {
		if (this.#disposed) return;
		this.#disposed = true;
		this.#clear(this.#debounceSlot, this.#timers.clearTimeout);
		this.#clear(this.#pauseSlot, this.#timers.clearTimeout);
		this.#clear(this.#capSlot, this.#timers.clearTimeout);
		this.#clear(this.#workSlot, this.#timers.cancelIdle);
		for (const u of this.#unsubscribe.splice(0)) u();
		for (const revision of [...this.#open.keys()]) this.#client.cancel(revision);
		this.#open.clear();
		this.#listeners.clear();
		this.#checks.dispose();
		this.#others.dispose();
	}

	#onEngine(s: EngineState): void {
		this.#engine = s;
		if (s === 'booting') this.#readyAt = null;
		else if (s !== 'failed' && this.#readyAt === null) this.#readyAt = this.#timers.now();
	}

	/** Where a run's round trip starts: when it was sent, or when the engine became ready. */
	#startOf(sent: Sent): number {
		return Math.max(sent.at, this.#readyAt ?? sent.at);
	}

	#onChange(origin: ChangeOrigin): void {
		if (this.#disposed) return;
		this.#batch(() => {
			if (origin === 'typing') {
				this.#derive.typed();
				this.#typingGoesOn();
				this.#debounce();
			} else {
				// 'intent', 'format', 'history', 'file': post first; then the diagnostics follow the text at
				// once, as for a keystroke (every state describes the text as it is); the index and
				// checks follow in idle tasks.
				const start = this.#timers.now();
				this.#runNow(undefined, true);
				measureTask(start, this.#timers.now(), ['post']);
				this.#derive.typed();
				this.#typingStopped();
				this.#kick();
			}
		});
	}

	/** Every keystroke restarts the pause; the cap is set at the first keystroke of a burst. */
	#typingGoesOn(): void {
		const pause = this.#pauseSlot;
		this.#clear(pause, this.#timers.clearTimeout);
		pause.armed = true;
		pause.handle = this.#timers.setTimeout(() => {
			pause.armed = false;
			this.#kick();
		}, TYPING_PAUSE_MS);
		const cap = this.#capSlot;
		if (cap.armed || this.#capPassed) return;
		cap.armed = true;
		cap.handle = this.#timers.setTimeout(() => {
			cap.armed = false;
			this.#capPassed = true;
			this.#kick();
		}, MAX_TYPING_WAIT_MS);
	}

	#typingStopped(): void {
		this.#clear(this.#pauseSlot, this.#timers.clearTimeout);
		this.#clear(this.#capSlot, this.#timers.clearTimeout);
		this.#capPassed = false;
	}

	/** Whether the steps that follow the text may run (module comment). */
	#follow(): boolean {
		return !this.#pauseSlot.armed || this.#capPassed;
	}

	/** Asks for an idle task when a derive step is due and none is asked for. */
	#kick(): void {
		const slot = this.#workSlot;
		if (slot.armed || this.#disposed || !this.#derive.due(this.#follow())) return;
		slot.armed = true;
		slot.handle = this.#timers.requestIdle(() => {
			slot.armed = false;
			if (this.#disposed) return;
			this.#batch(() => this.#work());
			this.#kick();
		}, IDLE_TIMEOUT_MS);
	}

	/**
	 * One idle task: one step, or file scans while the slice lasts. A task never chains a scan with
	 * a link, an index of the sent text or checks, so the longest task is the longest single step.
	 */
	#work(): void {
		const d = this.#derive;
		const start = this.#timers.now();
		const steps: string[] = [];
		d.beginTask();
		for (;;) {
			const out = d.step(this.#follow());
			if (!out) break;
			steps.push(out.kind);
			if (out.kind === 'shown') this.#show(out.shown);
			// Caught up with the text: the next keystroke starts a new burst (and a new cap).
			if (d.indexCurrent) this.#typingStopped();
			if (out.kind !== 'scan' || this.#timers.now() - start >= this.#sliceMs) break;
			if (!d.nextIsScan(this.#follow())) break;
		}
		d.endTask();
		if (steps.length > 0) measureTask(start, this.#timers.now(), steps);
	}

	#debounce(): void {
		const slot = this.#debounceSlot;
		this.#clear(slot, this.#timers.clearTimeout);
		slot.armed = true;
		slot.handle = this.#timers.setTimeout(() => {
			slot.armed = false;
			if (!this.#disposed) this.#batch(() => this.#runNow());
		}, this.#debounceMs);
	}

	#clear(slot: Slot, cancel: (handle: unknown) => void): void {
		if (!slot.armed) return;
		cancel(slot.handle);
		slot.armed = false;
	}

	/**
	 * `first`: the start run's answer from elsewhere (run-types.ts `ScheduleRunnerOptions.first`). `repeat`: the
	 * last answer will do for its own text; who asks for a run (`changed`) gets one, as the clock went on.
	 */
	#runNow(first?: ScheduleRunnerOptions['first'], repeat = false): void {
		this.#clear(this.#debounceSlot, this.#timers.clearTimeout);
		const snapshot = this.#ws.snapshot();
		for (const s of this.#open.values()) if (s.snapshot.version === snapshot.version) return;
		const revision = nextRevision(this.#client);
		const request = scheduleRequestOf(this.#ws, revision);
		const sent = this.#sent(request, snapshot);
		// A change that left the text of the last answer (only a baseline changed): the same answer.
		const last = this.#answered;
		if (repeat && last && sameRequest(last.request, request))
			first = () => Promise.resolve(last.result);
		if (!first) return this.#send(sent);
		// Open while it waits, as if sent: `pending`, and nothing else is sent at this version.
		this.#open.set(revision, sent);
		void ask(first, request, this.#timers, () => this.#client.ready()).then((result) => {
			if (this.#disposed || this.#open.get(revision) !== sent) return;
			const by = lastRevision.get(this.#client) ?? revision;
			if (result) {
				const newer = [...this.#open.keys()].some((r) => r > revision);
				this.#settled(
					sent,
					{ status: 'done', result: { ...result, revision }, latest: !newer },
					true,
				);
			} else if (by > revision) {
				// A newer run was sent meanwhile: the client would refuse this revision now.
				this.#settled(sent, { status: 'superseded', revision, by });
			} else {
				// Its round trip starts now.
				this.#send(this.#sent(request, snapshot));
			}
		});
	}

	#sent(request: ScheduleRequest, snapshot: WorkspaceSnapshot): Sent {
		return {
			revision: request.revision,
			request,
			snapshot,
			at: this.#timers.now(),
			wall: Date.now(),
		};
	}

	#send(sent: Sent): void {
		const { revision, request } = sent;
		this.#open.set(revision, sent);
		this.#client.schedule(request).then(
			(outcome) => this.#settled(sent, outcome),
			(error: unknown) =>
				this.#settled(sent, {
					status: 'failed',
					revision,
					error: { kind: 'internal', message: String(error) },
				}),
		);
	}

	/** An outcome of run `sent`; `cached` when `first` answered it, not the engine. */
	#settled(sent: Sent, outcome: ScheduleOutcome, cached = false): void {
		if (this.#disposed) return;
		this.#batch(() => {
			this.#open.delete(sent.revision);
			if (sent.revision <= this.#received) return;
			if (outcome.status === 'done') {
				this.#received = sent.revision;
				this.#answered = { request: sent.request, result: outcome.result };
				this.#derive.accept({
					sent,
					result: outcome.result,
					latest: outcome.latest,
					at: this.#timers.now(),
					started: this.#startOf(sent),
					...(cached && { cached }),
				});
				this.#kick();
			} else if (outcome.status === 'failed') {
				if (!this.#failure || sent.revision > this.#failure.revision) {
					this.#failureSnap = sent.snapshot;
					this.#failure = {
						revision: sent.revision,
						workspaceVersion: sent.snapshot.version,
						error: outcome.error,
						roundTripMs: this.#timers.now() - this.#startOf(sent),
					};
				}
			}
		});
	}

	show(scenario: string | null): void {
		if (scenario === this.#scenario) return;
		this.#scenario = scenario;
		const again = (r: RunRecord | null): RunRecord | null => {
			if (!r) return null;
			const result = showing(r.result, scenario);
			// Not "later" or "earlier": it is another scenario's finish.
			return result === r.result ? r : { ...r, result, finish: finishOf(result) };
		};
		this.#batch(() => {
			const same = this.#latest === this.#lastGood;
			this.#lastGood = again(this.#lastGood);
			this.#latest = same ? this.#lastGood : again(this.#latest);
		});
	}

	/** Records a result the derive step just showed. */
	#show(s: Shown): void {
		const { sent, latest, at, started, cached } = s.arrival;
		const result = showing(s.arrival.result, this.#scenario);
		const record: RunRecord = {
			revision: sent.revision,
			workspaceVersion: sent.snapshot.version,
			result,
			latest,
			diagnostics: s.diagnostics,
			hints: s.hints,
			finish: finishOf(result, this.#lastGood?.finish ?? null),
			// A cached result's own timings are an earlier run's; nothing ran for it here.
			timings: cached
				? null
				: {
						engine: result.timings,
						roundTripMs: at - started,
						processMs: s.processMs,
						longestTaskMs: s.longestTaskMs,
						shownMs: this.#timers.now() - at,
						sentAt: sent.wall,
					},
			...(cached && { cached }),
		};
		this.#latest = record;
		this.#latestSnap = sent.snapshot;
		if (result.ok) this.#lastGood = record;
		if (this.#failure && this.#failure.revision < sent.revision) this.#failure = null;
	}

	/** Runs `fn`, then publishes once; nested calls publish when the outermost one ends. */
	#batch(fn: () => void): void {
		this.#depth++;
		try {
			fn();
		} finally {
			this.#depth--;
			if (this.#depth === 0) {
				this.#publish();
				if (!this.#disposed) this.#checks.settle(this.#held());
				this.#pumpOthers();
			}
		}
	}

	#publish(): void {
		if (this.#disposed) return;
		const next = this.#compose();
		if (sameState(next, this.#state)) return;
		this.#state = next;
		for (const l of [...this.#listeners]) {
			try {
				l(next);
			} catch (error) {
				report(error);
			}
		}
	}

	#compose(): RunnerState {
		const pending = this.#debounceSlot.armed || this.#open.size > 0 || this.#derive.waiting > 0;
		const latest = this.#latest;
		const lastGood = this.#lastGood;
		const failure = this.#failure;
		const view = this.#derive.view;
		const status = runnerStatus({
			engine: this.#engine,
			pending,
			failed: failure !== null,
			latestOk: latest?.result.ok ?? null,
			errors: view.counts.errors,
		});
		const outdated =
			lastGood !== null &&
			(latest !== lastGood || (failure !== null && failure.revision > lastGood.revision));
		return {
			status,
			engine: this.#engine,
			pending,
			version: view.version,
			indexVersion: view.indexVersion,
			latest,
			lastGood,
			outdated,
			diagnostics: view.diagnostics,
			counts: view.counts,
			hints: view.hints,
			index: view.index,
			finish: lastGood?.finish ?? null,
			// A newer failed run has no record: its time is in `failure`, never an older run's.
			timings:
				failure && (!latest || failure.revision > latest.revision)
					? null
					: (latest?.timings ?? null),
			failure,
		};
	}
}

/**
 * `first`'s answer to `request`, or null: when it says so, rejects or throws, or gives no answer
 * within `FIRST_WAIT_MS` of the engine being ready (`ready` settling either way; at once when it
 * already is): a run cannot start before then, so waiting costs nothing (a later answer is
 * dropped). Never rejects.
 */
function ask(
	first: NonNullable<ScheduleRunnerOptions['first']>,
	request: ScheduleRequest,
	timers: Timers,
	ready: () => Promise<unknown>,
): Promise<ScheduleResult | null> {
	return new Promise((resolve) => {
		let done = false;
		let timer: { handle: unknown } | null = null;
		const wait = (): void => {
			if (!done) timer = { handle: timers.setTimeout(() => end(null), FIRST_WAIT_MS) };
		};
		const end = (r: ScheduleResult | null) => {
			done = true;
			if (timer) timers.clearTimeout(timer.handle);
			resolve(r);
		};
		try {
			ready().then(wait, wait);
		} catch {
			wait();
		}
		try {
			first(request).then(end, () => end(null));
		} catch {
			end(null);
		}
	});
}

/** Two requests with the same text; their revisions differ. */
function sameRequest(a: ScheduleRequest, b: ScheduleRequest): boolean {
	const [x, y] = [Object.keys(a.files), Object.keys(b.files)];
	return a.entry === b.entry && x.length === y.length && x.every((p) => a.files[p] === b.files[p]);
}

/** Two states that show the same: every field identical. */
function sameState(a: RunnerState, b: RunnerState): boolean {
	const keys = Object.keys(a) as Array<keyof RunnerState>;
	return keys.every((k) => a[k] === b[k]);
}
