// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Step 1 of the edit dispatcher (edits.svelte.ts): a fresh index, the plan (a Gantt action through
 * `planAction`, a view planner on the text now, or the intent as given), the checks of the targets
 * against the version they were read in (ADR-0018, edits-rebase.ts) and the edit API's dry run, all
 * on the current snapshot, or on a given one (a coalesced gesture's base, for a dry run only). Pure
 * apart from `ensureIndex`, which may derive the index now (it does not publish).
 *
 * The checks run on an intent or a Gantt action's plan, not on a planner's (it planned on the text
 * now), and only on a gesture's first call: its later calls plan on the gesture's base.
 *
 * `stale` (the index or the text moved under the plan) asks to plan again. Every other refusal,
 * `needs-schedule` included, is final: planning again at once would give the same answer.
 */
import type { ScheduleResult } from '../../engine/protocol';
import {
	checkAction,
	planAction,
	refusalMessage,
	type ActionContext,
	type ActionOutcome,
	type GanttAction,
	type ToastLabel,
} from '../gantt/intents';
import { inScenario, scenarioLabel, type Shown } from '../gantt/intents-scenario';
import { readMovePreference } from '../gantt/prefs';
import { report } from '../report';
import { workingTimeOf, type WorkingTime } from '../schedule/working-time';
import { ganttActionStrings, scenarioEditStrings, toastStrings } from '../strings';
import { applyIntent } from '../tjp/edit/apply';
import type { EditIntent, EditOptions, SourceRange, TjpEdit } from '../tjp/edit/types';
import type { SymbolIndex, TaskId, TextOnlyReason } from '../tjp/index';
import type { HistoryIntent } from '../workspace/history-steps';
import type { ChangeOrigin, WorkspaceSnapshot } from '../workspace/workspace';
import { rangeTarget, rebase, rebaser, type Kept } from './edits-rebase';
import type { Located } from './edits-settle';
import type {
	ActionSource,
	DispatchOutcome,
	DispatchRefusal,
	EditDispatcherDeps,
	Job,
	ViewPlanned,
} from './edits-types';

export type Prepared =
	| {
			readonly status: 'ready';
			readonly edit: TjpEdit;
			readonly label: ToastLabel;
			readonly constraint: boolean;
			/** The workspace version the edit was planned on. */
			readonly version: number;
			/** The snapshot and index it was planned on (a gesture's base). */
			readonly on: Base;
	  }
	/** `stale`: plan again on the newest snapshot and index; `outcome` is the refusal if not. */
	| { readonly status: 'replan'; readonly outcome: DispatchOutcome; readonly at?: Located }
	| { readonly status: 'done'; readonly outcome: DispatchOutcome; readonly at?: Located };

type Deps = Pick<EditDispatcherDeps, 'workspace' | 'runner' | 'storage' | 'zones' | 'target'>;

/** A snapshot and the index built from it. */
export interface Base {
	readonly snap: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}

/** Working time per result, so a burst of actions on one result builds it once. */
const workingTimes = new WeakMap<ScheduleResult, WorkingTime | null>();

const unprepared = (e: unknown): Prepared => {
	report(e);
	return { status: 'done', outcome: refused('unprepared', [], toastStrings.unprepared) };
};

/**
 * `later`: the call replaces its gesture's applied edit (a later call, after the unwind); it plans
 * on the gesture's base, as a dry run on `on` does, and is not checked.
 */
export function prepare(d: Deps, kept: Kept, job: Job, on?: Base, later = false): Prepared {
	let index: SymbolIndex;
	try {
		index = on?.index ?? d.runner.ensureIndex();
	} catch (e) {
		return unprepared(e);
	}
	const snap = on?.snap ?? d.workspace.snapshot();
	const at = (r: readonly SourceRange[]): { at?: Located } =>
		r[0] ? { at: { ...r[0], version: snap.version } } : {};
	// A gesture's later call and its dry run plan on the gesture's base: not checked (ADR-0018).
	const rb = rebaser(d.workspace, kept, snap, index, on || later ? Infinity : job.basedOn);
	let intent: EditIntent;
	let label: ToastLabel;
	let constraint: boolean;
	const shown = job.target?.(index) ?? null;
	if (job.kind === 'plan') {
		let p: ViewPlanned;
		try {
			p = job.plan(rb);
		} catch (e) {
			return unprepared(e);
		}
		if (p.status === 'unchanged') {
			const message = p.message ?? ganttActionStrings.noop['already-set'];
			return { status: 'done', outcome: { status: 'noop', reason: 'already-set', message } };
		}
		if (p.status === 'not-possible') {
			return { status: 'done', outcome: refused('planner', p.at, p.message), ...at(p.at) };
		}
		({ intent, label } = p);
		constraint = p.constraint ?? false;
	} else if (job.kind === 'action') {
		// A gesture plans every call on the schedule its first call saw (coalesce.ts).
		const source = job.gesture?.source ?? job.source;
		const planned = planAction(job.action, contextOf(d, source, index, shown));
		if (planned.status === 'ask-move-preference') {
			return { status: 'done', outcome: { ...planned, basedOn: job.basedOn } };
		}
		if (planned.status === 'not-possible') {
			const outcome = refused(planned.reason, planned.at, refusalMessage(planned.reason));
			return { status: 'done', outcome, ...at(planned.at) };
		}
		({ intent, label, constraint } = planned);
	} else {
		intent = job.intent;
		label = job.o.label;
		constraint = job.o.constraint ?? false;
	}
	if (job.kind !== 'plan') {
		const now = rebase(intent, rb);
		if (!now) {
			const ref = rangeTarget(intent);
			const outcome = refused('target-changed', [], refusalMessage('target-changed'));
			// "Show in text" goes to where the old range is now.
			return { status: 'done', outcome, ...(ref && { at: { ...ref.item, version: ref.basedOn } }) };
		}
		intent = now;
	}
	if (shown) {
		intent = inScenario(intent, shown.id);
		label = scenarioLabel(label, intent, shown, index);
	}
	const stale = refused('stale', [], refusalMessage('stale'));
	if (index.version !== snap.version) return { status: 'replan', outcome: stale };
	const confirmShared = job.o.confirmShared === true;
	const r = applyIntent(snap, index, intent, { confirmShared });
	if (r.status === 'edit') {
		const ready = { edit: r.edit, label, constraint, version: snap.version, on: { snap, index } };
		return { status: 'ready', ...ready };
	}
	if (r.status === 'noop') {
		// The value to take away is not this scenario's: it comes from the plan, which an edit here leaves.
		const above = shown && intent.type === 'removeAttr' && intent.scenario === shown.id;
		const message = above ? scenarioEditStrings.fromAbove : ganttActionStrings.noop[r.reason];
		return { status: 'done', outcome: { status: 'noop', reason: r.reason, message } };
	}
	const outcome = refused(r.reason, r.at, refusalMessage(r.reason), r.textOnly);
	if (r.reason === 'stale') return { status: 'replan', outcome, ...at(r.at) };
	if (r.reason === 'shared-declaration' && !confirmShared) {
		const affects = r.affects ?? [];
		return { status: 'done', outcome: { status: 'confirm-shared', affects, basedOn: job.basedOn } };
	}
	return { status: 'done', outcome, ...at(r.at) };
}

/**
 * A dry run of a Gantt action on the current text, applying nothing: what a drop would do, for
 * the gestures' checks at drag start and on a link target (phase-2.md 7.3). Null when there is no
 * answer to give (the index could not be built, or the text has moved past it: ask again).
 */
export function checkOn(
	d: Deps,
	action: GanttAction,
	source: ActionSource,
	opts: EditOptions = {},
): ActionOutcome | null {
	let index: SymbolIndex;
	try {
		index = d.runner.ensureIndex();
	} catch (e) {
		report(e);
		return null;
	}
	const snap = d.workspace.snapshot();
	if (index.version !== snap.version) return null;
	const shown = d.target?.()(index) ?? null;
	return checkAction(action, contextOf(d, source, index, shown), snap, opts);
}

/** The `ActionContext` for a Gantt action on `index` (intents.ts). */
export function contextOf(
	d: Deps,
	source: ActionSource,
	index: SymbolIndex,
	shown: Shown | null,
): ActionContext {
	const result = source.result;
	let wt: WorkingTime | null = null;
	if (result) {
		if (!workingTimes.has(result)) {
			workingTimes.set(result, result.project ? workingTimeOf(result.project, d.zones) : null);
		}
		wt = workingTimes.get(result) ?? null;
	}
	return {
		index,
		result,
		analysis: source.analysis,
		wt,
		...(d.zones ? { zones: d.zones } : {}),
		move: readMovePreference(d.storage ?? null),
		...(d.target ? { writes: shown?.id ?? null } : {}),
	};
}

export function refused(
	reason: DispatchRefusal,
	at: readonly SourceRange[],
	message: string,
	textOnly?: TextOnlyReason,
): DispatchOutcome {
	return { status: 'refused', reason, at, message, ...(textOnly ? { textOnly } : {}) };
}

/** A task's id after `moveTask` puts it under `parent` (its local id stays). */
export function movedId(task: TaskId, parent: TaskId | null): TaskId {
	const local = task.slice(task.lastIndexOf('.') + 1);
	return parent === null ? local : `${parent}.${local}`;
}

/**
 * The task id an intent (or a history entry's intent) changes, old to new: a `moveTask` to another parent, or a `renameTask`
 * whose `id` sets a new local id (polish item 15). Null when no id changes.
 */
export function renamedBy(i: HistoryIntent): readonly [TaskId, TaskId] | null {
	if (i.type === 'moveTask') {
		const to = movedId(i.task, i.parent);
		return to === i.task ? null : [i.task, to];
	}
	if (i.type !== 'renameTask' || i.id === undefined) return null;
	const dot = i.task.lastIndexOf('.');
	const to = dot < 0 ? i.id : `${i.task.slice(0, dot)}.${i.id}`;
	return to === i.task ? null : [i.task, to];
}

/**
 * Per history intent, whether it can change ids (ADR-0018 decision 2): 1, or 0 when only a
 * `renamedBy` one does (a `moveTask` to another parent, a `renameTask` with `id`). Exhaustive, so a
 * new intent type must be classified here; a type not listed (none compiles) counts as 1.
 */
export const ID_CHANGES = {
	text: 1,
	addTask: 1,
	deleteTask: 1,
	addResource: 1,
	deleteResource: 1,
	gapToTask: 1,
	moveTask: 0,
	renameTask: 0,
	setAttr: 0,
	removeAttr: 0,
	addDepends: 0,
	removeDepends: 0,
	setDependsGap: 0,
	allocate: 0,
	addAllocation: 0,
	removeAllocation: 0,
	replaceAllocation: 0,
	moveResource: 0,
	renameResource: 0,
	setResourceAttr: 0,
	removeResourceAttr: 0,
	setProjectHeader: 0,
	setProjectAttr: 0,
	removeProjectAttr: 0,
	setWorkingHours: 0,
	addLeave: 0,
	updateLeave: 0,
	removeLeave: 0,
	clearLeave: 0,
	declareFlag: 0,
	// Including a file reads its declarations: ids can appear (and go again on undo).
	addInclude: 1,
	moveToFile: 0,
	setCustomAttr: 0,
	addBooking: 0,
	removeBooking: 0,
	addStatusNote: 0,
	setStatusNote: 0,
	removeStatusNote: 0,
	freeze: 0,
	unfreeze: 0,
	clearBookings: 0,
	setUpCosts: 0,
	turnOffCosts: 0,
	setDefaultRate: 0,
	setFixedCost: 0,
	setPayment: 0,
	setTaskAccount: 0,
	addAccount: 0,
	addReport: 0,
	addScenario: 0,
	renameScenario: 0,
	deleteScenario: 0,
	setBaseline: 0,
	renameBaseline: 0,
	deleteBaseline: 0,
	setAllocation: 0,
	setLimit: 0,
	addShift: 0,
	assignShift: 0,
	removeShift: 0,
	setLinkEnds: 0,
	replacePerson: 0,
	setResourceFlag: 0,
	batch: 0,
	format: 0,
} as const satisfies Record<HistoryIntent['type'], 0 | 1>;

/**
 * Whether a workspace change can change ids: typing, a change of no known intent, and the intents
 * above. An undo or redo is classified by its entry's intent (the history applies it as the
 * change's edit).
 */
export const changesIds = (origin: ChangeOrigin, i?: { readonly type: string }): boolean =>
	origin !== 'format' &&
	(!i ||
		(ID_CHANGES as Partial<Record<string, 0 | 1>>)[i.type] !== 0 ||
		renamedBy(i as HistoryIntent) !== null);

/**
 * A gesture's total of zero (`size-step` by 0, `move` by 0 days): back to where the gesture began.
 * The Gantt would refuse it as `at-limit`; a gesture takes its edit out instead.
 */
export function isZeroTotal(job: Job): boolean {
	if (job.kind !== 'action') return false;
	const a = job.action;
	return (a.type === 'size-step' && a.steps === 0) || (a.type === 'move' && a.days === 0);
}
