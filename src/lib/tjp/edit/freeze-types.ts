// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a view needs to freeze a plan (ADR-0029, phase-5.md release 10). Everything is a pure function of
 * the text, its index and a result of the engine, in modules that load with the view:
 *
 * - freeze.ts: importing it adds the handlers of `freeze`, `unfreeze` and `clearBookings`, their names and
 *   the texts of their refusals.
 * - freeze-plan.ts: the functions of `FreezeApi` below.
 *
 * **The way through the sheet:**
 *
 * 1. `freezeState` says whether the plan is frozen, and to which day; `lastFreezeDay` the last day that may
 *    be asked for (today in the plan's zone).
 * 2. `planFreeze` with the schedule on screen (up to date, without errors) gives the intent, the tasks that
 *    are behind and the warnings; or a refusal, with the tasks in `affects`.
 * 3. `withWorkLeft` adds the ticked rows: one `batch`, so one edit and one Undo.
 * 4. `frozenTexts` gives the plan's files after that intent, without touching the workspace: the caller
 *    schedules them (they need the same `options` as the plan). A no-op says there is nothing to do.
 * 5. `freezeOutcome` compares the two results: with `errors`, nothing may be written and the message names
 *    the tasks; else the sheet shows `moved` and asks.
 * 6. On a yes: `Workspace.addFile(plan.path, '')` when the file is not there, then `dispatch` the same intent.
 *    It carries the version it was made from (`basedOn`): when any text has changed since, the answer is
 *    `target-changed`; start again at 2.
 *
 * **The way out** of an error of a frozen plan (`freezeState` says `frozen`): `findWayOut` with the first
 * error and the way to schedule files with the plan's `options`. It tries before it answers, at most five
 * schedules, so ask it once for a text, behind the message:
 *
 * - `all: false`: "Clear recorded work" of `tasks`; the plan then schedules.
 * - `all: true`: clearing some is not enough, "Unfreeze" is; `tasks` lose their frozen work.
 * - null: the plan stops without its freeze too. Offer Undo alone.
 *
 * Dispatch `intent` as it is; when the text has changed since the question, ask again.
 */
import type { EngineMessage, ScheduleResult } from '../../../engine/protocol';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SourceRange, SymbolIndex } from '../index';
import type { ZoneOffsets } from '../values/civil';
import type { EditIntent, IntentOf, Noop, Refused, TaskId, WorkspacePath } from './types';

export interface FreezeAsk {
	readonly ws: WorkspaceSnapshot;
	/** Built from `ws`, with the zone data (`EditDispatcher` has one). */
	readonly index: SymbolIndex;
	/** The schedule on screen: of this text, and `ok`. */
	readonly result: ScheduleResult;
	/** The day, `2026-01-21`: work before its midnight in the plan's zone is kept. */
	readonly day: string;
}

/** The recorded work of a plan, as its text has it. */
export interface FreezeState {
	/** `plan-bookings.tji` beside `plan.tjp`, whether it is there or not. */
	readonly path: WorkspacePath;
	/** Whether the plan has the file. */
	readonly exists: boolean;
	/** The plan reads that file, it holds work, and `trackingscenario` is set: "Freeze" is "Freeze again". */
	readonly frozen: boolean;
	/** The plan's status date (epoch seconds); null when it follows the clock, or a macro writes it. */
	readonly now: number | null;
}

export type NoWorkLeft =
	/** A task after it has recorded work already: a longer one would push into it. In `blocked.by`. */
	| 'successor'
	/** Its size is a length, a duration or two dates. */
	| 'no-effort'
	/** The effort is written in a macro. */
	| 'text-only';

/** A task whose recorded progress is behind what the freeze would record (`APART` in tracking/expected.ts). */
export interface BehindTask {
	readonly task: TaskId;
	/** Recorded, and what the frozen work comes to; both in percent. */
	readonly complete: number;
	readonly expected: number;
	/** What will be recorded, in hours of effort. */
	readonly booked: number;
	/** The effort as written, `10d`; '' when it has none. */
	readonly effort: string;
	/** What to start "Work left" with, from the recorded progress: `7d`; '' when `blocked`. */
	readonly left: string;
	readonly blocked: { readonly why: NoWorkLeft; readonly by: readonly TaskId[] } | null;
}

export type FreezeWarning =
	/** TaskJuggler forgets who of a `persistent` choice began: dates hold, somebody else may go on. */
	| { readonly kind: 'persistent'; readonly task: TaskId }
	/** People with different efficiencies whose hours add up to just less than the effort in any order. */
	| { readonly kind: 'reopens'; readonly task: TaskId };

export interface FreezePlan {
	readonly status: 'ready';
	readonly path: WorkspacePath;
	/** Whether `Workspace.addFile(path, '')` is needed before the intent is dispatched. */
	readonly addFile: boolean;
	readonly intent: IntentOf<'freeze'>;
	/** The scenario whose work is kept: the tracked one, or the plan's own. */
	readonly scenario: string;
	/** How much is written: people with work, tasks with work. */
	readonly people: number;
	readonly tasks: number;
	readonly behind: readonly BehindTask[];
	readonly warnings: readonly FreezeWarning[];
}

export interface MovedTask {
	readonly task: TaskId;
	/** Minutes since the project's start; null when it could not be scheduled. */
	readonly from: { readonly start: number | null; readonly end: number | null };
	readonly to: { readonly start: number | null; readonly end: number | null };
}

export interface FreezeOutcome {
	/** Errors the plan did not have. With one, the freeze must not be written. */
	readonly errors: readonly EngineMessage[];
	/** The tasks those are about, as far as they can be told. */
	readonly errorTasks: readonly TaskId[];
	/** Tasks without subtasks whose dates differ, in plan order; not those of `changed`. */
	readonly moved: readonly MovedTask[];
	/** TaskJuggler's "booked a little over its effort" and the like, which come with a freeze: one line. */
	readonly warnings: number;
}

/** The files of a plan, to schedule. */
export type FrozenFiles = Readonly<Record<WorkspacePath, string>>;

/** What clears the recorded work in the way of an error; the plan schedules after it. */
export interface WayOut {
	/** `clearBookings` for each task, in one edit, or `unfreeze`. */
	readonly intent: IntentOf<'batch'> | IntentOf<'unfreeze'>;
	/** All of the freeze goes. */
	readonly all: boolean;
	/** The tasks whose recorded work goes, in plan order. */
	readonly tasks: readonly TaskId[];
}

export interface FreezeApi {
	freezeState(ws: WorkspaceSnapshot, index: SymbolIndex): FreezeState;
	/** `at`: the clock, in epoch seconds. */
	lastFreezeDay(
		project: { readonly timezone: string | null },
		at: number,
		zones?: ZoneOffsets,
	): string;
	/**
	 * Refusals: `freeze-early` (midnight of the day is before the status date, or before the end of work
	 * recorded by hand), `freeze-alap`, `freeze-effort-set`, `freeze-scenarios`, `freeze-unreadable` (the bookings file holds
	 * something else, or is read in another way), `needs-schedule` (the result is not `ok`), and those of the
	 * statements written (`text-only`, `macro-in-body`, `syntax-error`).
	 */
	planFreeze(ask: FreezeAsk): FreezePlan | Refused;
	/** `left`: the new "Work left" of the ticked rows, `3d`. `invalid-value` with the task in `affects`. */
	withWorkLeft(
		ask: FreezeAsk,
		plan: FreezePlan,
		left: ReadonlyMap<TaskId, string>,
	): IntentOf<'freeze'> | IntentOf<'batch'> | Refused;
	/**
	 * The files of the plan after `intent` (`freeze`, or a `batch` with one), also while the bookings file is
	 * not there yet; the workspace stays as it is. A no-op when the plan says all of it already.
	 */
	frozenTexts(
		ws: WorkspaceSnapshot,
		index: SymbolIndex,
		intent: EditIntent,
	): FrozenFiles | Refused | Noop;
	/** `changed`: tasks that were to move, the ticked rows. */
	freezeOutcome(
		before: ScheduleResult,
		after: ScheduleResult,
		scenario: string,
		changed?: ReadonlySet<TaskId>,
	): FreezeOutcome;
	findWayOut(
		ws: WorkspaceSnapshot,
		index: SymbolIndex,
		message: EngineMessage,
		schedule: (files: FrozenFiles) => Promise<ScheduleResult>,
	): Promise<WayOut | null>;
	/** Where the recorded work of a person or a task is written, by hand and frozen. */
	recordedAt(
		index: SymbolIndex,
		of: { readonly task?: TaskId; readonly resource?: string },
	): readonly SourceRange[];
}
