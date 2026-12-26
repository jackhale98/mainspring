// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Types of the edit API (phase-1.md 6.5). Additions to the spec's interface, for T11 and Phase 2:
 *
 * - `LeaveRef` names a leave by its item range (`LeaveSite.items`), which the spec leaves open,
 *   and the workspace version that range was read in (ADR-0018; `target-changed` when it is not
 *   the index's version).
 * - RefusalReason gains `stale` (the index was not built from this snapshot) and
 *   `shared-declaration` (the target lies in a file TaskJuggler reads in several include visits,
 *   so one text change edits several engine ids; 15.8, 15.15). The refusal lists those ids in
 *   `affects`. `EditOptions.confirmShared` lets the intent through only when its handler declares
 *   the change the same in every visit (`IntentHandler.sameInEveryVisit`, apply.ts).
 * - A refusal may carry the blocking text-only reason (`textOnly`).
 * - `TjpEdit` is a `WorkspaceEdit`, so `Workspace.apply` takes it as it is.
 * - `EditOp`: one change an intent asks for, built by layout.ts and checked by apply.ts.
 *
 * Phase 3 (phase-3.md 6.5) adds `clearLeave` and `gapToTask`. Polish item 15 adds `renameTask`'s
 * optional `id`. Phase 4 (phase-4.md 21, "New file") adds `addInclude`, and `addResource` takes
 * `members` (`NewMember`) so one edit adds a group with its first member (user, 2026-12-17).
 * `moveToFile` (user, 2026-12-22) moves a declaration to another file, and adds the refusal
 * `reading-order`.
 *
 * Over 400 lines because of the list of intents, which is one type.
 *
 * Phase 5 (phase-5.md 5.4) adds `setCustomAttr`, `addTask`'s `people` and `custom`, `EditOp.opaque`,
 * the refusals `undeclared-attribute` and `declared-otherwise`; `addBooking`, `removeBooking`, the refusals
 * from `inherits-bookings` on (bookings-checks.ts); `scenario`, `addScenario` and `not-in-scenario`;
 * `renameScenario` and `deleteScenario` (ADR-0026);
 * and the intents of release 6: `setAllocation`, `setLimit`, the three of shifts, `setLinkEnds`,
 * `replacePerson` and `setResourceFlag`; those of release 9, status notes (ADR-0029); and those of
 * release 11, costs (ADR-0030; costs-types.ts says how a view uses them).
 */
import type { ReadyKind, ReadyOptions } from '../../reports/ready';
import type { ChangeSet } from '@codemirror/state';
import type { BaselineTask } from '../../baselines/file';
import type { WorkspaceEdit, WorkspaceSnapshot } from '../../workspace/workspace';
import type { WorkspacePath } from '../../workspace/paths';
import type {
	CustomValue,
	PropertyKind,
	ResourceId,
	SourceRange,
	SymbolIndex,
	TaskId,
	TextOnlyReason,
} from '../index';
import type { Span } from '../text-only';
import type { Weekday } from '../values';

export type { CustomValue, ResourceId, SourceRange, Span, TaskId, Weekday, WorkspacePath };

export type TaskAttr =
	| 'effort'
	| 'duration'
	| 'length'
	| 'start'
	| 'end'
	| 'minstart'
	| 'maxend'
	| 'scheduling'
	| 'milestone'
	| 'priority'
	| 'note'
	| 'complete'
	| 'flags'
	| 'responsible';
export type ResourceAttr = 'efficiency' | 'rate' | 'email' | 'managers';
export type ProjectAttr =
	'timezone' | 'now' | 'timeformat' | 'currency' | 'dailyworkinghours' | 'weekstartsmonday';
/**
 * What an included file is for (phase-4.md 21): 'people' ("People and settings") or 'tasks'. It
 * decides only where `addInclude` writes the `include` line (include-add.ts).
 */
export type IncludeKind = 'people' | 'tasks';
/** Text as TaskJuggler writes it ('5d', '2026-03-02-09:00', 'alap'); booleans for flags; id lists. */
export type AttrValue = string | boolean | readonly string[];
export type Scope = { kind: 'project' } | { kind: 'resource'; resource: ResourceId };
export type LeaveType = 'holiday' | 'annual' | 'special' | 'sick' | 'unpaid' | 'unemployed';
export interface LeaveSpec {
	type: LeaveType;
	name?: string;
	/** A date. */
	start: string;
	/** A date, or a duration such as '+2d'. */
	end?: string;
}
/** A member written with a new group (`addResource` `members`). */
export interface NewMember {
	readonly name: string;
	readonly id?: string;
}
/**
 * A custom attribute as `extend task|resource { reference Issue "Issue" }` declares it. The id starts
 * with a capital letter (TaskJuggler's rule); `name` is what report columns show.
 */
export interface CustomDecl {
	id: string;
	name: string;
	type: CustomValue['type'];
}
/** A leave item, by its range as `LeaveSite.items` gives it (ADR-0018). */
export interface LeaveRef {
	readonly item: SourceRange;
	/** The workspace version `item` was read in (the index's `version`). Required. */
	readonly basedOn: number;
}

/** What a status note says (ADR-0029). The planner makes text TaskJuggler accepts from it. */
export interface StatusNote {
	/** On the plan's timing resolution, inside its dates: '2026-12-24-14:00'. */
	readonly date: string;
	/** One line. */
	readonly headline: string;
	/**
	 * A level's id (`green`, `yellow`, `red`, or one of the plan's own). Null writes none, and TaskJuggler
	 * then counts the note as the lowest level: it is the task's newest, so a plain remark on a red task
	 * clears the red. A view starts from the level the task has (the engine's `journal.alerts`).
	 */
	readonly alert: string | null;
	/** Left out, and named at the start of the headline, when declared after the task (ADR-0029). */
	readonly author: ResourceId | null;
	/** Plain text of any length, written so that TaskJuggler reads no markup in it. */
	readonly details: string | null;
}

/** Work of a person that stays where it is: one stretch without a break, in epoch seconds (ADR-0029). */
export interface FrozenItem {
	readonly task: TaskId;
	readonly start: number;
	/** Exclusive. */
	readonly end: number;
}
export interface FrozenStart {
	readonly task: TaskId;
	readonly start: number;
	readonly end?: number;
}
export interface FrozenWork {
	/** A group, too: it gets an empty block, as TaskJuggler's own freeze writes one. */
	readonly resource: ResourceId;
	/** By start; no two of them at one time. */
	readonly items: readonly FrozenItem[];
}

/** A charge as the app writes one (ADR-0030): an amount once, or for each calendar day the task lasts. */
export interface FixedCost {
	/** `1200` or `90.25`. */
	readonly amount: string;
	readonly when: 'onstart' | 'onend' | 'perday';
}

export type EditIntent =
	/** `scenario`: one below the top one, for sizes, dates, complete and priority (task-attrs-scenario.ts). */
	| { type: 'setAttr'; task: TaskId; attr: TaskAttr; value: AttrValue; scenario?: string }
	| { type: 'removeAttr'; task: TaskId; attr: TaskAttr; scenario?: string }
	/**
	 * Declares a scenario in the project header, below `parent` (scenarios.ts). `top`: the name of the
	 * plan's own one, where the header declares none yet; "Plan" without it.
	 */
	| { type: 'addScenario'; id: string; name: string; parent: string; top?: string }
	/** Changes the name in the scenario's declaration; its id stays (scenarios-manage.ts). */
	| { type: 'renameScenario'; id: string; name: string }
	/** Removes a scenario with every value written for it. Not the top one (scenarios-manage.ts). */
	| { type: 'deleteScenario'; id: string }
	/** ADR-0026: the baselines beside the plan. `at` is when it is set, in epoch minutes. */
	| { type: 'setBaseline'; name: string; at: number; tasks: readonly BaselineTask[] }
	| { type: 'renameBaseline'; id: string; name: string }
	| { type: 'deleteBaseline'; id: string }
	/**
	 * `id`: also set the task's local id, in the same edit (polish item 15; task-rename-id.ts says
	 * when that is allowed and `followingId` gives the id that follows the name).
	 */
	| { type: 'renameTask'; task: TaskId; name: string; id?: string }
	/**
	 * `people`: written as one `allocate`, without anyone the task inherits from its parent.
	 * `custom`: custom attributes, written first in the body; one that is not declared yet gets its
	 * `extend` line in the project header, in the same edit (custom-declare.ts).
	 */
	| {
			type: 'addTask';
			parent: TaskId | null;
			index: number;
			id?: string;
			name: string;
			attrs?: ReadonlyArray<readonly [TaskAttr, AttrValue]>;
			people?: readonly ResourceId[];
			custom?: ReadonlyArray<{ readonly decl: CustomDecl; readonly value: CustomValue }>;
	  }
	| { type: 'deleteTask'; task: TaskId }
	| { type: 'moveTask'; task: TaskId; parent: TaskId | null; index: number }
	/** `task` is the successor. */
	| { type: 'addDepends'; task: TaskId; target: TaskId }
	| { type: 'removeDepends'; task: TaskId; target: TaskId }
	| {
			type: 'setDependsGap';
			task: TaskId;
			target: TaskId;
			gap: { kind: 'gapduration' | 'gaplength'; value: string } | null;
	  }
	/** Replaces the task's own plain list. */
	| { type: 'allocate'; task: TaskId; resources: readonly ResourceId[] }
	| { type: 'addAllocation'; task: TaskId; resource: ResourceId }
	| { type: 'removeAllocation'; task: TaskId; resource: ResourceId }
	| { type: 'replaceAllocation'; task: TaskId; from: ResourceId; to: ResourceId }
	/**
	 * `members`: child resources written inside the new block after its attributes, in order, so
	 * one edit adds a group with its first members (user, 2026-12-17). Each id is the given one or
	 * a slug of the name, as for the resource itself; an empty list adds no members.
	 */
	| {
			type: 'addResource';
			parent: ResourceId | null;
			index: number;
			id?: string;
			name: string;
			attrs?: ReadonlyArray<readonly [ResourceAttr, AttrValue]>;
			members?: readonly NewMember[];
	  }
	| { type: 'deleteResource'; resource: ResourceId }
	| { type: 'moveResource'; resource: ResourceId; parent: ResourceId | null; index: number }
	| { type: 'renameResource'; resource: ResourceId; name: string }
	| { type: 'setResourceAttr'; resource: ResourceId; attr: ResourceAttr; value: AttrValue }
	| { type: 'removeResourceAttr'; resource: ResourceId; attr: ResourceAttr }
	/** `end`: a date or `+17w`. A date keeps a length a length, unless it is written `- 2026-06-30`. */
	| { type: 'setProjectHeader'; name?: string; start?: string; end?: string }
	| { type: 'setProjectAttr'; attr: ProjectAttr; value: AttrValue }
	| { type: 'removeProjectAttr'; attr: ProjectAttr }
	| {
			type: 'setWorkingHours';
			scope: Scope;
			days: readonly Weekday[];
			hours: ReadonlyArray<readonly [string, string]> | 'off';
	  }
	| { type: 'addLeave'; scope: { kind: 'global' } | Scope; leave: LeaveSpec }
	| { type: 'updateLeave'; leave: LeaveRef; to: LeaveSpec }
	| { type: 'removeLeave'; leave: LeaveRef }
	/**
	 * Removes [start, end) from every leave item of the scope it overlaps: an item inside goes, an
	 * item over one edge is trimmed, an item spanning the range is split in two. One edit
	 * (phase-3.md 6.5; leave-clear.ts). `start` and `end` are dates; `end` is exclusive.
	 */
	| { type: 'clearLeave'; scope: { kind: 'global' } | Scope; start: string; end: string }
	/**
	 * `task` depends on `target` with a gap: inserts a waiting task before `task` that depends on
	 * `target` and lasts the gap (gaplength -> length, gapduration -> duration), and points `task`'s
	 * item at it, gap removed. One edit (phase-3.md 6.5; gap-task.ts). The id is made from `name`
	 * when not given.
	 */
	| { type: 'gapToTask'; task: TaskId; target: TaskId; name: string; id?: string }
	| { type: 'declareFlag'; flag: string }
	/**
	 * Writes `include "<file>"` in the entry `.tjp`, the name relative to the entry's directory, at
	 * the place `kind` gives (include-add.ts; phase-4.md 21). `file` is a workspace `.tji` file; with
	 * `adding`, a file about to be added (`Workspace.addFile`) that need not exist yet, planned as
	 * if it were there (`canInclude`, include-check.ts). Without `adding`, a file that is not in the
	 * workspace is `unknown-target`.
	 */
	| { type: 'addInclude'; file: WorkspacePath; kind: IncludeKind; adding?: boolean }
	/**
	 * Moves a task's or a person's declaration, with everything in it, into another file of the
	 * plan; its id and parent stay (file-move.ts). `file` is a workspace `.tji` or the entry. A file
	 * nothing includes yet must be blank: the edit writes its `include` line too.
	 */
	| { type: 'moveToFile'; kind: PropertyKind; id: string; file: WorkspacePath }
	/**
	 * Sets a custom attribute of a task or a person, or removes it (`value: null`). `declare` writes
	 * its `extend` line in the project header, in the same edit, when it is not declared yet
	 * (custom-attr.ts).
	 */
	| {
			type: 'setCustomAttr';
			kind: PropertyKind;
			id: string;
			attr: string;
			value: CustomValue | null;
			declare?: CustomDecl;
	  }
	/**
	 * Records work: `resource` worked on `task` from `start` to `end` (exclusive), in their working
	 * hours. `start` is a date, `end` a date or `+2d` (days of the calendar). `scenario`: null for the
	 * top one; the plan's tracking scenario is `bookingScenario` (bookings-checks.ts). The planner
	 * knows a status date only from the text: without a `now` there, and for days with no working time,
	 * which would book nothing, the caller refuses from the schedule (lib/tracking/record.ts).
	 */
	| {
			type: 'addBooking';
			task: TaskId;
			resource: ResourceId;
			start: string;
			end: string;
			scenario: string | null;
	  }
	/**
	 * `booking`: the range of a booking's statement or of one of its intervals (`BookingSite`), read
	 * in workspace version `basedOn` (ADR-0018).
	 */
	| { type: 'removeBooking'; task: TaskId; booking: SourceRange; basedOn: number }
	/** ADR-0029: a status note is a `journalentry` in the task's own body (status-notes.ts). */
	| { type: 'addStatusNote'; task: TaskId; note: StatusNote }
	/**
	 * `at`: the range of the entry's statement, read in workspace version `basedOn` (ADR-0018). Its flags
	 * and its summary stay as they are.
	 */
	| { type: 'setStatusNote'; task: TaskId; at: SourceRange; basedOn: number; note: StatusNote }
	| { type: 'removeStatusNote'; task: TaskId; at: SourceRange; basedOn: number }
	/**
	 * ADR-0029: keeps `work`, all of it before `until` without what is recorded by hand, in the plan's
	 * bookings file (freeze.ts), and sets `now`, `trackingscenario` and the `include`. The file must be there
	 * (`Workspace.addFile`). `work` is in the order it is written, everybody of the plan in it, and a person
	 * twice where the hours of a task only add up in another order. `starts`: a task sized by length
	 * or duration whose people began later than the task, with its start (epoch seconds); with its `end` too
	 * where it is over and would run again from the date. Made by `planFreeze` from the text of version
	 * `basedOn`: with any change of the text since, it is `target-changed`.
	 */
	| {
			type: 'freeze';
			/** The new status date, `2026-01-21`. */
			until: string;
			/** The tracked scenario. */
			scenario: string;
			work: readonly FrozenWork[];
			starts: readonly FrozenStart[];
			basedOn: number;
	  }
	/** Empties the bookings file and removes its `include` and a `trackingscenario` of the top scenario; `now` stays. */
	| { type: 'unfreeze' }
	/**
	 * Removes recorded work, frozen or by hand; an interval over an edge is trimmed, one around both is split.
	 * Null: any. `start` and `end` are dates; `end` is exclusive.
	 */
	| {
			type: 'clearBookings';
			of: { readonly task: TaskId | null; readonly resource: ResourceId | null };
			scenario: string | null;
			start: string | null;
			end: string | null;
	  }
	/**
	 * The options of a person's `allocate` item on a task, all four of them (allocation-options.ts).
	 * `select`: how one is chosen among the person and the alternatives; null for none written.
	 * A view must build it from the text as it is when the edit is planned (`allocationOptions`), not
	 * from what it drew: with all four in it, the second of two quick edits would undo the first.
	 */
	| {
			type: 'setAllocation';
			task: TaskId;
			resource: ResourceId;
			alternatives: readonly ResourceId[];
			select: string | null;
			persistent: boolean;
			mandatory: boolean;
	  }
	/** One limit of a task or a person (`dailymax`, `6h`), or null to remove it (limits.ts). */
	| { type: 'setLimit'; of: PropertyKind; id: string; limit: string; value: string | null }
	/** Declares a shift; a day with no hours is a day off, one left out keeps the plan's (shifts.ts). */
	| {
			type: 'addShift';
			id: string;
			name: string;
			hours: ReadonlyArray<readonly [Weekday, ReadonlyArray<readonly [string, string]>]>;
	  }
	/** Puts a person on a shift from `start` to `end` (exclusive), or takes them off it (shifts.ts). */
	| { type: 'assignShift'; resource: ResourceId; shift: string; start: string; end: string }
	| { type: 'removeShift'; resource: ResourceId; shift: string; start: string; end: string }
	/**
	 * Which ends the link from `target` (predecessor) to `task` binds: `from` the predecessor's, `to`
	 * the successor's (default its start). Its gap stays (link-ends.ts).
	 */
	| {
			type: 'setLinkEnds';
			task: TaskId;
			target: TaskId;
			from: 'start' | 'end';
			to?: 'start' | 'end';
	  }
	/** Puts `to` in the place of `from` in every allocation, as one edit (replace-person.ts). */
	| { type: 'replacePerson'; from: ResourceId; to: ResourceId }
	/** A flag of a person; declares the flag on first use (resource-flags.ts). */
	| { type: 'setResourceFlag'; resource: ResourceId; flag: string; on: boolean }
	/**
	 * ADR-0030: writes the default rate, the accounts, `balance`, the currency, and a `chargeset` at the
	 * start of each top-level task that has none anywhere in it (costs.ts). `rate` null and `currency` ''
	 * leave the plan's own as it is. `accounts`: the two top-level accounts that count, or new ones; without
	 * it those of an earlier time (`CostsState.found`), else new ones.
	 */
	| {
			type: 'setUpCosts';
			rate: string | null;
			currency: string;
			accounts?: { readonly cost: string; readonly revenue: string } | 'new';
	  }
	/** Removes the `balance` line; rates, accounts and amounts stay. */
	| { type: 'turnOffCosts' }
	/** The rate of everyone declared after it who has none; null removes it. */
	| { type: 'setDefaultRate'; rate: string | null }
	/** The task's `charge`, or null to remove it. It gets the first cost account when it has none. */
	| { type: 'setFixedCost'; task: TaskId; cost: FixedCost | null }
	/** What a milestone brings in: a `charge` on a revenue account. Null removes both (costs-task.ts). */
	| { type: 'setPayment'; task: TaskId; amount: string | null }
	/** The account of the task and everything in it that sets none. Null: back to the inherited one. */
	| { type: 'setTaskAccount'; task: TaskId; account: string | null }
	/** An account in another one; without `id` it is made from the name. */
	| { type: 'addAccount'; id?: string; name: string; parent: string }
	/** A ready-made report's definition, under a name none of `taken` nor of the text has (add-report.ts). */
	| {
			type: 'addReport';
			report: ReadyKind;
			options: ReadyOptions;
			taken: readonly string[];
	  }
	/** Several intents as one edit and one undo step, in this order (batch.ts). */
	| { type: 'batch'; intents: readonly BatchIntent[] }
	/** Produced by formatFile only. */
	| { type: 'format'; file: WorkspacePath };

/** What a `batch` may hold: intents that name their target by its id, and change no id. */
export type BatchIntent = Extract<
	EditIntent,
	{
		type:
			| 'setAttr'
			| 'removeAttr'
			| 'addBooking'
			| 'addStatusNote'
			| 'freeze'
			| 'clearBookings'
			| 'setFixedCost'
			| 'setPayment'
			| 'setTaskAccount';
	}
>;

export type IntentType = EditIntent['type'];
export type IntentOf<K extends IntentType> = Extract<EditIntent, { type: K }>;

/** Why a plan cannot be frozen; the tasks are in `Refused.affects`. The texts come with the handlers. */
export type FreezeRefusal =
	/** Its midnight is before the status date, or before the end of work recorded by hand. */
	| 'freeze-early'
	/** A task planned backwards has work before the date. */
	| 'freeze-alap'
	/** An `effortdone` or `effortleft` on a task with work before the date. */
	| 'freeze-effort-set'
	/** The bookings file holds something other than recorded work, or recorded work cannot be read. */
	| 'freeze-unreadable'
	/** A scenario below the tracked one differs before the date, or is not right below it. */
	| 'freeze-scenarios';

/** Why the app does not write a cost. The texts come with the handlers (strings-costs.ts). */
export type CostRefusal =
	/** The text has a form only the text can edit (`CostLock`). */
	| 'cost-form'
	/** A payment is for a milestone. */
	| 'not-a-milestone'
	/** A milestone lasts no day, so an amount per day is nothing. */
	| 'milestone-per-day'
	/** The plan has no account the amount could go to: costs are off. */
	| 'costs-off'
	/** The plan has accounts, and which two count is not said (`CostsState.choose`). */
	| 'costs-which'
	/** A milestone has a payment or a fixed cost, not both. */
	| 'cost-other'
	/** A charge there would be left without an account, which TaskJuggler refuses. */
	| 'charge-no-account'
	/** Tasks are charged to that account, so it cannot get accounts below it. */
	| 'account-in-use'
	/** A move would change an account that a macro, or a statement for another scenario, has a say in. */
	| 'cost-hidden';

export type RefusalReason =
	| FreezeRefusal
	| CostRefusal
	/** A plan with costs, and costs.ts is not loaded yet (costs-hook.ts). */
	| 'costs-loading'
	| 'unknown-target'
	| 'text-only'
	| 'macro-in-body'
	| 'invalid-value'
	| 'conflicting-attribute'
	| 'inherited'
	| 'id-collision'
	| 'cycle'
	| 'unfixable-reference'
	| 'undeclared-flag'
	/** No `extend` declares the custom attribute, and the intent does not ask to declare it. */
	| 'undeclared-attribute'
	/** The custom attribute is declared with another type, or with a value for each scenario. */
	| 'declared-otherwise'
	| 'unsafe-text'
	| 'needs-schedule'
	| 'syntax-error'
	| 'unsupported-form'
	| 'stale'
	| 'shared-declaration'
	/** The text would be read at another moment, and a statement in between would apply differently. */
	| 'reading-order'
	/**
	 * ADR-0018: the target was read in an older version and the text now no longer holds the same
	 * logical target (a touched range, another declaration under the id, a changed child list).
	 * Unlike `stale`, planning again does not help.
	 */
	| 'target-changed'
	/** An attribute that is written for the whole plan only. */
	| 'not-in-scenario'
	/** A scenario below the tracking scenario takes its bookings from there. */
	| 'inherits-bookings'
	/** The person is a group. */
	| 'booking-group'
	/** The person is declared after the place in the task where the booking goes. */
	| 'booking-person-later'
	/** The task has subtasks. */
	| 'booking-container'
	| 'booking-milestone'
	/** The task is planned backwards from its end. */
	| 'booking-alap'
	/** The task has an `effortdone` or `effortleft`. */
	| 'booking-effort-set'
	/** With a booking, nothing says when the task ends. */
	| 'booking-no-end'
	/** The person has a booking in that time already, on this task or another. */
	| 'booking-overlap'
	/** It ends after the plan's `now`. */
	| 'booking-future'
	/** All of it before the task's own `start`. */
	| 'booking-before-start'
	/** Outside the fixed dates of a group the task is in. */
	| 'booking-outside-group'
	/** Outside the project's dates. */
	| 'booking-outside'
	/** Not on the plan's timing resolution. */
	| 'booking-resolution';
export type NoopReason = 'already-set' | 'already-linked' | 'not-present';

export interface TjpEdit extends WorkspaceEdit {
	/** One undo step in Phase 2; every transaction of the edit carries it as `tjpEditId`. */
	readonly id: string;
	readonly intent: EditIntent;
	/** TjpFile.version each change applies to (changed files only). */
	readonly base: Readonly<Record<WorkspacePath, number>>;
	/** Per changed file, from its base text. */
	readonly changes: Readonly<Record<WorkspacePath, ChangeSet>>;
	/** Per changed file, from its text after the edit back to the base text. */
	readonly inverse: Readonly<Record<WorkspacePath, ChangeSet>>;
	/** Declared target regions, in pre-edit coordinates; every change lies inside one. */
	readonly targets: Readonly<Record<WorkspacePath, readonly SourceRange[]>>;
	/** Post-edit, e.g. the new value. */
	readonly select: SourceRange | null;
}

export interface Refused {
	readonly status: 'refused';
	readonly reason: RefusalReason;
	readonly at: readonly SourceRange[];
	/** For `text-only` and `syntax-error` from a text-only range: the rule that blocked. */
	readonly textOnly?: TextOnlyReason;
	/**
	 * For `shared-declaration`: the task and resource ids the text change would edit; for a freeze the tasks
	 * in the way, for `freeze-scenarios` the scenarios.
	 */
	readonly affects?: readonly string[];
}
export interface Noop {
	readonly status: 'noop';
	readonly reason: NoopReason;
}
export type EditResult = { readonly status: 'edit'; readonly edit: TjpEdit } | Noop | Refused;

/**
 * One change of an edit, in pre-edit coordinates of `file`: replace [from, to) with `insert`.
 * apply.ts checks `element` and the change range against the text-only ranges (both must be
 * safe, 15.10), refuses syntax errors in the statement around `element`, and declares the target
 * region `target` (default: the smallest span holding the element and the change).
 */
export interface EditOp {
	readonly file: WorkspacePath;
	readonly from: number;
	readonly to: number;
	readonly insert: string;
	/** The element the op edits: a value, statement, item or block; an insertion point. */
	readonly element: Span;
	readonly target?: Span;
	/** The part of `insert` (offsets into it) to select after the edit. */
	readonly select?: Span;
	/**
	 * Opaque statements the handler reads itself (an `extend`, a custom attribute): being opaque
	 * does not make them, or what is in them, text-only for this op. Macros in them still do.
	 */
	readonly opaque?: readonly Span[];
}

/** What an intent handler gives back: the ops of its edit, or a refusal, or a no-op. */
export type IntentPlan = readonly EditOp[] | Refused | Noop;

export interface EditOptions {
	/** Let an edit of text read in several include visits through (`shared-declaration`). */
	readonly confirmShared?: boolean;
	/** The edit id (default: a fresh one). */
	readonly id?: string;
}

/** What an intent handler gets: the snapshot, the index built from it, and the options. */
export interface EditContext {
	readonly ws: WorkspaceSnapshot;
	readonly index: SymbolIndex;
	readonly opts: EditOptions;
}

export function refused(
	reason: RefusalReason,
	at: readonly SourceRange[] = [],
	extra: { textOnly?: TextOnlyReason; affects?: readonly string[] } = {},
): Refused {
	return { status: 'refused', reason, at, ...extra };
}

export function noop(reason: NoopReason): Noop {
	return { status: 'noop', reason };
}

const statusOf = (x: unknown): unknown =>
	typeof x === 'object' && x !== null && 'status' in x ? x.status : undefined;

export function isRefused(x: unknown): x is Refused {
	return statusOf(x) === 'refused';
}

export function isNoop(x: unknown): x is Noop {
	return statusOf(x) === 'noop';
}
