// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Engine protocol: the shared types (phase-0 spec 3.1) and the worker messages (spec 3.2).
 * Decisions on `now`, `bookings`, late results and dates are in ADR-0002.
 * This module holds types only; it has no runtime code.
 *
 * Over 400 lines on purpose (CLAUDE.md): it is the one wire contract between the worker and the
 * app, and the bridge's serializer is written against it. Splitting it would scatter the schema
 * and its versions across files.
 *
 * Result schema v2 (phase-2 spec 6.1) adds fields only; every v1 field keeps its meaning:
 * `ProjectInfo.dailyWorkingHours` and `workingTime`, and per task scenario `direction`,
 * `complete`, `depends` and `precedes` (`DependencyResult`). The worker messages are unchanged.
 *
 * Fast path (phase-2 spec 6.12, spike T19, ADR-0010): `ScheduleRequest.retain` and `fast`, and the
 * fast-path fields of `Timings`. `files` always carries the full text; a request the bridge cannot
 * run fast runs in full, with the same result.
 *
 * Result schema v3 (phase-3 spec 6.1, ADR-0014 #1) adds fields only, for the workload, calendar and
 * explainer: `ProjectInfo.weekStartsMonday` and `leaves`, per resource scenario `workingTime` and
 * `leaves` (`ResourceScenarioResult`), and per task scenario `allocate`. Every v2 field keeps its
 * meaning. engine/bridge/serialize.rb writes them (T6).
 *
 * Result schema v4 (phase-5 spec 5.3, ADR-0023) adds fields only, for tracking, scenarios and the
 * allocation and limit controls: `ProjectInfo.trackingScenario`, per task scenario
 * `expectedComplete`, `gauge`, `recorded` and `limits`, per `allocate` item `select`, `persistent`
 * and `mandatory`, and per resource scenario `limits`. Every v3 field keeps its meaning. The
 * goldens hold the schema `GOLDEN_SCHEMA_VERSION` names (engine/golden/lib.mjs).
 *
 * Result schema v5 (phase-5 spec, "Releases 9 to 11"; ADR-0029, ADR-0030) adds `ScheduleResult.journal`
 * and `costs` (T42), each absent when the plan has none. Every v4 field keeps its meaning.
 */

/** Strictly increasing per EngineClient. */
import type { ReportMade, ReportRequest, ReportsOpened, ReportsRequest } from './reports-protocol';

export type Revision = number;
/** Integer minutes since ProjectInfo.start (a UTC instant). See 11.14. */
export type Minutes = number;
/** Workspace-relative POSIX path: no leading '/', no '..', no backslashes. */
export type WorkspacePath = string;

export interface ScheduleRequest {
	/** Full workspace text, UTF-8. */
	files: Readonly<Record<WorkspacePath, string>>;
	/** The .tjp to schedule; must be a key of `files`. */
	entry: WorkspacePath;
	revision: Revision;
	/** EXTENSION to the plan, see 11.4 and ADR-0002. */
	options?: ScheduleOptions;
	/**
	 * Keep this run's parsed project as the base of later fast runs (engine/bridge/fast_path.rb).
	 * It costs a copy of the project (`Timings.retainMs`). The worker keeps one base: only the next
	 * run with `retain` replaces it.
	 */
	retain?: boolean;
	/** Run by rewriting values in the kept base instead of parsing `files` (ADR-0010). */
	fast?: FastPatch;
}

/** In-place value rewrites relative to the text of the run `base` (phase-2 spec 6.12). */
export interface FastPatch {
	/** The revision of a full run sent with `retain: true`. */
	base: Revision;
	edits: FastEdit[];
}

export interface FastEdit {
	/** The task's full id. */
	task: string;
	attribute: FastAttr;
	/** Top scenario only: null. */
	scenario: null;
	/** The value as written in the new text ('7d', '2026-03-09'). */
	value: string;
	/** Where the statement is: its only line, unchanged in count. */
	file: WorkspacePath;
	/** 1-based. */
	line: number;
}

export type FastAttr = 'effort' | 'length' | 'duration' | 'start' | 'end' | 'priority' | 'complete';
export interface ScheduleOptions {
	/** ISO 8601 UTC ("2026-01-05T09:00:00Z"). Used only when the plan has no `now`. Golden/test use. */
	now?: string;
}

export interface ScheduleResult {
	revision: Revision;
	/** False if a fatal or error message stopped scheduling. */
	ok: boolean;
	/** Null if parsing failed before the project header. */
	project: ProjectInfo | null;
	/** Declaration pre-order. */
	tasks: TaskResult[];
	/** Declaration pre-order. */
	resources: ResourceResult[];
	/** Canonical order, see spec 6.3. */
	bookings: BookingResult[];
	/** Emission order. */
	messages: EngineMessage[];
	/**
	 * v5. Absent when the plan has no `journalentry` (nor a status in a `timesheet` or `statussheet`), and
	 * when it did not parse.
	 */
	journal?: JournalResult;
	/**
	 * v5. Absent when the plan has no `balance` at its top level (one inside a report does not count),
	 * and when it did not parse. After a run that stopped while scheduling (`ok` false) the amounts are
	 * those of what was booked until then: show the last good run's, as for the dates.
	 */
	// T42: absent also when an amount is no finite number, which needs a `dailyworkinghours 0.0`.
	costs?: CostsResult;
	/** Never compared. */
	timings: Timings;
}

/** v5. The plan's status notes (ADR-0029). */
export interface JournalResult {
	/** `alertlevels`, least severe first. */
	// T42: TaskJuggler takes '#RGB' and '#RRGGBB' and checks only that the text contains one of them, so
	// a plan's own color can be any text: check it before it goes into a style.
	levels: Array<{ id: string; name: string; /** As written. */ color: string }>;
	/** In reading order. */
	entries: JournalEntryResult[];
	/**
	 * Task id to level id, for tasks above the first level only: TaskJuggler's own rule
	 * (`Journal#alertLevel`) at the project's end. A task has the level of its newest entry; a group the
	 * worst of its subtasks, unless its own entry is newer.
	 */
	alerts: Record<string, string>;
}

export interface JournalEntryResult {
	of: { kind: 'project' | 'task' | 'resource'; /** '' for the project. */ id: string };
	date: Minutes;
	headline: string;
	/** A level's id. */
	alert: string;
	/** A resource id. */
	author: string | null;
	/** As written in the plan (rich text source). */
	summary: string | null;
	details: string | null;
	flags: string[];
	source: { file: WorkspacePath; /** From 1. */ line: number } | null;
}

/** v5. Amounts in `CostsResult.currency`, not rounded. */
export interface Amount {
	/** Over the whole project. */
	total: number;
	/** Up to `ProjectInfo.now`. */
	toDate: number;
}

/**
 * v5. The plan's costs and revenues (ADR-0030), by the formulas TaskJuggler's reports use:
 * engine/bridge/serialize_costs.rb says which.
 */
export interface CostsResult {
	currency: string;
	/** The two account ids of `balance`. */
	costAccount: string;
	revenueAccount: string;
	/** The two accounts and all below them, in declaration pre-order. */
	accounts: Array<{ id: string; name: string; parent: string | null }>;
	/** Start of each calendar month in the plan's zone; the first is the project's start, so 0. */
	months: Minutes[];
	/** Keyed by scenario id; active scenarios only. */
	scenarios: Record<string, ScenarioCosts>;
}

export interface ScenarioCosts {
	/** By task id, every task with an amount. A group has the sum of its subtasks and its own charges. */
	tasks: Record<string, { cost: Amount; revenue: Amount }>;
	/**
	 * By resource id, every person (no groups) with an amount: booked time times rate on tasks charged to
	 * the cost account, by the task's share for it.
	 */
	people: Record<string, Amount>;
	/**
	 * By account id, every one of `CostsResult.accounts`. `byMonth` runs parallel to `months` and adds up to
	 * the total (serialize_costs.rb names the two cases where a native monthly report does not). `credits` are
	 * included, and a group has the sum of its accounts.
	 */
	accounts: Record<string, Amount & { byMonth: number[] }>;
	/**
	 * Ids of the tasks without subtasks that have booked work or a charge, and no cost or revenue
	 * account: they are in no amount. In declaration pre-order.
	 */
	withoutAccount: string[];
}

export interface ProjectInfo {
	id: string;
	name: string;
	version: string | null;
	/** ISO 8601 UTC with 'Z'. */
	start: string;
	/** ISO 8601 UTC with 'Z'. */
	end: string;
	/** ISO 8601 UTC with 'Z'. */
	now: string;
	/** As written in the plan; null if unset. */
	timezone: string | null;
	timingResolutionMin: number;
	/** Declaration pre-order. */
	scenarios: ScenarioInfo[];
	/**
	 * v2. Hours in a working day (`dailyworkinghours`, default 8).
	 *
	 * Working durations (`effort`, `effortdone`, `effortleft`, `length`, `gaplength`, limits) are
	 * converted by TaskJuggler's workingDuration rule (TjpSyntaxRules.rb:7667-7682) to scoreboard
	 * slots: `slots = round(value * factor / (timingResolutionMin * 60))`, with `factor` in seconds:
	 * - 'min': 60; 'h': 3600;
	 * - 'd': 3600 * dailyWorkingHours;
	 * - 'w': 3600 * dailyWorkingHours * weeklyWorkingDays;
	 * - 'm': 3600 * dailyWorkingHours * monthlyWorkingDays;
	 * - 'y': 3600 * dailyWorkingHours * yearlyWorkingDays.
	 *
	 * The products are taken left to right in doubles, as here. Ruby keeps an integer value times
	 * an integer factor an Integer and then divides as integers, truncating before the rounding;
	 * that changes the result only for a whole number of minutes that is not a multiple of the
	 * resolution ('10min' at 15-minute resolution is 0 slots). `duration` is calendar time instead:
	 * `trunc(value * f / (timingResolutionMin * 60))` with f 60, 3600, 86400, 604800, 2628002.88
	 * and 31536000 s (TjpSyntaxRules.rb:562-574); `gapduration` is in `gapDurationMin`.
	 */
	dailyWorkingHours: number;
	/**
	 * v2. Working days per week for the 'w' unit, as Project#weeklyWorkingDays computes it
	 * (Project.rb:542-545): the weekly hours of the global working hours, in whole hours
	 * (WorkingHours.rb:168-176 divides integers), divided by `dailyworkinghours` (also as integers
	 * when the plan writes an integer). 5 for the default 40 h and 8 h. Null only when that is not
	 * finite (`dailyworkinghours 0.0`).
	 */
	weeklyWorkingDays: number | null;
	/**
	 * v2. Working days per month for the 'm' unit: `yearlyworkingdays / 12` as the rule computes
	 * it (TjpSyntaxRules.rb:7674-7675), so an integer `yearlyworkingdays 260` gives 21, not 21.67.
	 */
	monthlyWorkingDays: number;
	/** v2. `yearlyworkingdays` (default 260.714, Project.rb:106), the 'y' unit's day count. */
	yearlyWorkingDays: number;
	/**
	 * v2. Global working time over the project frame as [start, end) pairs: ascending, disjoint,
	 * touching pairs merged, every bound a multiple of `timingResolutionMin`. Read slot by slot
	 * from TaskJuggler's project scoreboard (`Project#isWorkingTime`): the global working hours
	 * minus global leaves, in the plan's time zone, so DST is already applied. Empty when parsing
	 * failed, because TaskJuggler builds the scoreboard only when it schedules.
	 */
	workingTime: Array<[start: Minutes, end: Minutes]>;
	/**
	 * v3. `weekstartsmonday` (default true): week buckets start on Monday, else on Sunday, at local
	 * midnight in the plan's time zone.
	 */
	weekStartsMonday: boolean;
	/**
	 * v3. The global leaves as declared (`project['leaves']`), in plan order. A `vacation` reads as
	 * `holiday`. Empty when parsing failed, as `workingTime` is.
	 */
	// T6: "empty when parsing failed": the header holds the leaves read before the error, but the
	// result has no tasks or resources then either, so the serializer sends none.
	leaves: ProjectLeave[];
	/**
	 * v4. The id of the scenario `trackingscenario` names, or null. TaskJuggler plans it and every
	 * scenario below it in projection mode: nobody is booked before `now` except by `booking`
	 * lines. Of the scenarios below it, only those with no scenario below themselves inherit
	 * bookings, each from the scenario right above it; one in the middle has only its own. The id
	 * may name a scenario that is not active, and then no task has a result for it.
	 */
	trackingScenario: string | null;
}

/**
 * v3. TaskJuggler's leave types (`LeaveList::Types`), in its order: project 1, annual 2, special 3,
 * sick 4, unpaid 5, holiday 6, unemployed 7. The index is what bits 2 to 5 of a resource
 * scoreboard slot hold. A slot holds one type; which one wins where leaves overlap is
 * TaskJuggler's precedence (ResourceScenario#initScoreboard), not decided here.
 */
export type EngineLeaveType =
	'project' | 'annual' | 'special' | 'sick' | 'unpaid' | 'holiday' | 'unemployed';

/** v3. One global leave (`ProjectInfo.leaves`). */
export interface ProjectLeave {
	type: EngineLeaveType;
	/**
	 * The leave's name as TaskJuggler holds it, or null. TaskJuggler 3.8.4 keeps no leave names, so
	 * this is null for every leave; take a name from the text (`LeaveSite.items`) instead.
	 */
	// T6: the contract said "the name as written". TaskJuggler drops every leave's name at parse
	// time, not only a vacation's (rule_leave passes rule_vacationName's result, which has no
	// action: TjpSyntaxRules.rb:2301-2305, 7498-7502), so the engine cannot send one. The field
	// stays, so a later bridge that captures names needs no schema change.
	name: string | null;
	/** [start, end) as declared. */
	// T2: "as declared" is read as not clipped to the project frame: the bounds may be negative or
	// past the frame's end. The scoreboard fields (`ResourceScenarioResult`) are inside the frame.
	interval: [start: Minutes, end: Minutes];
}
export interface ScenarioInfo {
	id: string;
	name: string;
	parent: string | null;
	active: boolean;
}

/** Line and column are 1-based. */
export interface SourceRef {
	file: WorkspacePath;
	/** Null when TaskJuggler reports line 0 (no line information). */
	line: number | null;
	/** TaskJuggler 3.8.4 records no columns, so the bridge emits null (T4). */
	column: number | null;
}

export interface TaskResult {
	/** Full path, e.g. "app.editor". */
	id: string;
	name: string;
	parent: string | null;
	/** Null when TaskJuggler has no source file information for the property. */
	source: SourceRef | null;
	milestone: boolean;
	/** Keyed by scenario id; active scenarios only. */
	scenarios: Record<string, TaskScenarioResult>;
}
export interface TaskScenarioResult {
	scheduled: boolean;
	start: Minutes | null;
	end: Minutes | null;
	/** Resource ids, sorted by resource pre-order. */
	allocated: string[];
	criticalness: number;
	/** Null when scheduling stopped before TaskJuggler computed it (it starts as nil). */
	pathCriticalness: number | null;
	/**
	 * v2. Scheduling direction as TaskJuggler holds it after scheduling (its `forward` flag). The
	 * last of `scheduling`, `start` and `depends` (asap) or `end` and `precedes` (alap) in the task
	 * wins, otherwise the parent's value, and `effortdone`/`effortleft` force asap. Containers
	 * report the value they hold too.
	 */
	direction: 'asap' | 'alap';
	/**
	 * v2. `complete` in percent as TaskJuggler holds it for this scenario after scheduling: the
	 * plan's value, or null when unset. TaskJuggler computes a completion only when something
	 * queries it; the engine runs no reports, so only a `fail` or `warn` condition that reads
	 * completion can make it non-null without a `complete` in the plan.
	 */
	complete: number | null;
	/**
	 * v2. This task's start waits on these (`depends` after inheritance: the parent's entries,
	 * then the task's own), in TaskJuggler's order. When `ok` is false the dependency graph may
	 * contain cycles: TaskJuggler's loop check runs after resolution (Project.rb:1103-1113), and a
	 * run that stopped earlier never made it. Walk it with a visited set.
	 */
	depends: DependencyResult[];
	/** v2. This task's end must come before these (`precedes` after inheritance), in
	 *  TaskJuggler's order. */
	precedes: DependencyResult[];
	/**
	 * v3. The task's `allocate` items after inheritance (TaskScenario 'allocate'), in TaskJuggler's
	 * order. `allocated` lists only the people who were booked; this is what the task asked for.
	 * Containers report the list they hold too (their children inherit it).
	 */
	allocate: AllocateItem[];
	/**
	 * v4. How far the task should be at `ProjectInfo.now`, in percent, by TaskJuggler's own
	 * calcTaskCompletion (TaskScenario.rb:2439-2474). Not rounded. A task without subtasks: 100
	 * when it ended by `now`, 0 when it has not started, else the share of its effort booked before
	 * `now`, or of its calendar time for a length or duration task. It never reads the task's own
	 * `complete`. More than 100 when more work is recorded than the task's effort (TaskJuggler only
	 * warns): show at most 100.
	 *
	 * A group: the average of its direct children, where a child counts with its recorded
	 * `complete` when it has one and with its calculated value otherwise. So a group's number is
	 * what TaskJuggler's reports show for the group, not a figure from dates alone.
	 *
	 * Null when TaskJuggler cannot say: the task, or a child without a recorded value that the
	 * average needs, has no start or end.
	 */
	expectedComplete: number | null;
	/**
	 * v4. TaskJuggler's gauge (calcGauge, TaskScenario.rb:2500-2531). A task without subtasks:
	 * `complete` against `expectedComplete` by exact comparison, so nearly every running task with
	 * a recorded value is ahead or behind; without a recorded value it is always `on`. A group: the
	 * worst of its children, in the order on, ahead, behind, unknown; its own `complete` is not
	 * read. `unknown` when a date is missing.
	 */
	gauge: TaskGauge;
	/**
	 * v4. The work the plan's `booking` lines record for this task in this scenario, one entry per
	 * person, in resource pre-order; [] when there are none. A scenario that inherits its bookings
	 * (`ProjectInfo.trackingScenario`) shows those. The intervals are the lines' own, so with `sloppy` they span
	 * nights, weekends and leave: the slots actually worked are these intervals cut with the
	 * task's `ScheduleResult.bookings` of the same person. `bookings` holds what the lines and the
	 * scheduler booked together; this is only what was written down.
	 */
	recorded: RecordedWork[];
	/**
	 * v4. The task's own `limits`, in TaskJuggler's order. The limits of every task above it apply
	 * to it too (TaskScenario.rb:125-134) and are on those tasks.
	 */
	limits: LimitResult[];
}

/** v4. See `TaskScenarioResult.gauge`. */
export type TaskGauge = 'ahead' | 'on' | 'behind' | 'unknown';

/** v4. One person's recorded work on a task (`TaskScenarioResult.recorded`). */
export interface RecordedWork {
	resource: string;
	/** [start, end) as written: ascending, disjoint, touching or overlapping pairs merged. */
	intervals: Array<[start: Minutes, end: Minutes]>;
}

/**
 * v4. One upper or lower limit of a task or a resource. TaskJuggler counts booked slots in
 * periods from the start of `interval`: 24 hours for `daily…`, 7 days for `weekly…`, 30 days (not
 * a calendar month) for `monthly…`, the whole interval for `maximum` and `minimum`
 * (Limits.rb:180-236). Only the `…max` kinds and `maximum` hold the scheduler back.
 */
export interface LimitResult {
	/** The keyword: 'dailymax', 'dailymin', 'weeklymax', 'weeklymin', 'monthlymax', 'monthlymin', 'maximum' or 'minimum'. */
	kind: string;
	/** Working time per period, in minutes. */
	minutes: number;
	/**
	 * [start, end) where the limit applies, as TaskJuggler holds it: the limit's `period`, or the
	 * project frame, with both bounds moved back to midnight, to the start of the week or to the
	 * first of the month. It may start before the frame (negative minutes) and end before the plan
	 * does: a weekly limit does not cover the frame's last, incomplete week.
	 */
	interval: [start: Minutes, end: Minutes];
	/** The one person it counts (`{ resources … }` on a task's limit); null counts everyone. */
	resource: string | null;
}

/** v3. One `allocate` item of a task scenario (`TaskScenarioResult.allocate`). */
export interface AllocateItem {
	/**
	 * Resource ids in order: first the written resource, then its alternatives. A group stays
	 * the group's id, as written; it is not expanded into its members.
	 */
	candidates: string[];
	/**
	 * v4. How TaskJuggler picks among the candidates (`select`); 'minallocated' when the plan does
	 * not say (Allocation.rb:33).
	 */
	select: AllocateSelect;
	/** v4. `persistent`: the first person picked keeps the task. */
	persistent: boolean;
	/** v4. `mandatory`: nobody works on the task in a slot where this item has no one. */
	mandatory: boolean;
}

/** v4. TaskJuggler's selection modes (`AllocateItem.select`). */
export type AllocateSelect = 'maxloaded' | 'minloaded' | 'minallocated' | 'order' | 'random';

/**
 * v2. One resolved `depends` or `precedes` entry of a task scenario. Entries TaskJuggler rejects
 * are left out: an id that names no task, the task itself, its child or parent, and a task an
 * earlier entry of the same list names (TaskScenario#checkDependency). TaskJuggler reports these
 * as `task_depend_*` errors. When `ok` is false, `depends` and `precedes` may form cycles, so
 * consumers must not assume a DAG (see `TaskScenarioResult.depends`).
 */
export interface DependencyResult {
	/** The other task's full id. */
	task: string;
	/**
	 * Whether the edge attaches to the other task's end (true) or start (false). The default is
	 * true for `depends` (after the predecessor's end) and false for `precedes` (before the
	 * successor's start); `onend` and `onstart` change it.
	 */
	onEnd: boolean;
	/** `gapduration`: calendar minutes. 0 when unset. */
	gapDurationMin: number;
	/** `gaplength`: working minutes (scoreboard slots x `timingResolutionMin`). 0 when unset. */
	gapLengthMin: number;
}

export interface ResourceResult {
	id: string;
	name: string;
	parent: string | null;
	/** Null when TaskJuggler has no source file information for the property. */
	source: SourceRef | null;
	group: boolean;
	/** Keyed by scenario id; active scenarios only. */
	scenarios: Record<string, ResourceScenarioResult>;
}

/** One resource in one scenario. All interval lists are inside the project frame. */
export interface ResourceScenarioResult {
	efficiency: number;
	/**
	 * v3. The slots the resource could work, free or booked (ResourceScenario#getWorkSlots
	 * semantics: its working hours or shifts, minus global and its own leaves), as [start, end)
	 * pairs: ascending, disjoint, touching pairs merged. Every booking of the resource lies inside
	 * it: a booked slot holds the task, and getWorkSlots counts it. Slots booked with `overtime`
	 * are included, so booked time never exceeds this list.
	 *
	 * `null` means exactly `ProjectInfo.workingTime` (the common case: the project's working hours
	 * and only global leaves); read it as that list. Leaf resources only; [] for groups (their
	 * roll-ups are the sums of their members).
	 */
	// T6: overtime: a user `booking` with `overtime` on off hours or leave replaces that slot's
	// value with the task, so the slot is here and not in `leaves` (checked natively: a 3 h
	// Saturday booking and a 2 h booking on annual leave both read as working time). ADR-0014 #3
	// is amended by the main session for what "over" means then.
	// T6: null: main-session ruling at the T6 review (2026-11-16). v3 doubled the result (every
	// leaf of syn-20 and gantt-500 repeated the project's list), and receiving it cost a long task
	// on a throttled phone.
	workingTime: Array<[start: Minutes, end: Minutes]> | null;
	/**
	 * v3. The working time the resource lost to leave: the slots of its scoreboard that carry a
	 * leave type (bits 2 to 5) and lie in its working hours (bit 1, the off-hours bit, clear: the
	 * scoreboard keeps it on leave slots, ResourceScenario.rb:841-866), which is what
	 * ResourceScenario#getLeaveSlots counts. Off-hours leave slots are not sent. Merged per type,
	 * types in `EngineLeaveType` order, and a type with no slots has no entry. Global leaves are on
	 * every resource's scoreboard, so they appear here too, and each slot counts for the one type
	 * the scoreboard holds. Disjoint from `workingTime`, so the sum per bucket is exactly the
	 * working time lost to leave as TaskJuggler counts it (getTimeOffSlots; the heatmap's hatch,
	 * `LoadModel.leave`). Where two global leaves overlap, TaskJuggler marks the slots off hours, so
	 * they are in neither list: T9 fills such days in from `ProjectInfo.leaves` when it draws the
	 * hatch.
	 *
	 * Leaf resources only; [] for groups, as for `workingTime`: TaskJuggler passes a group's
	 * `leaves` down to its members (the attribute is inherited from the parent), so the members'
	 * entries already show them.
	 *
	 * Not for drawing declared leaves: the Calendar view draws a person's leaves from the symbol
	 * index (`LeaveSite`) and global ones from `ProjectInfo.leaves`.
	 */
	// T2: ruling of the main session at the T2 review (2026-11-14). It replaces 6.1's "off-hours
	// slots inside a leave are included", so that the hatch is derived exactly from engine data.
	// T6: one TaskJuggler quirk: where two global leaves overlap, initScoreboard marks the slot as
	// off hours (ResourceScenario.rb:842-849 reads the first leave's value as "not working time"),
	// so a working day under two global leaves is in neither list (checked natively; TaskJuggler's
	// own leave and time-off reports count it the same way). The project's `workingTime` treats it
	// as leave (Project.rb:1291-1299). The T9 sentence above is the main session's ruling at the
	// T6 review.
	leaves: ResourceLeaves[];
	/**
	 * v4. The person's `limits` after inheritance from the group and the project, in TaskJuggler's
	 * order; `resource` is null in each. A group shows the list it holds. It is not a limit on the
	 * group's total: every member has a copy with a counter of its own (ResourceScenario.rb:160-168).
	 */
	limits: LimitResult[];
}

/** v3. One leave type's slots in a resource's working hours (`ResourceScenarioResult.leaves`). */
export interface ResourceLeaves {
	type: EngineLeaveType;
	/** [start, end): ascending, disjoint, touching pairs merged. */
	intervals: Array<[start: Minutes, end: Minutes]>;
}

/** Allocated time from the scoreboard after scheduling, including user `booking`s. See 11.5. */
export interface BookingResult {
	scenario: string;
	resource: string;
	task: string;
	/** Ascending, contiguous slots merged. */
	intervals: Array<[start: Minutes, end: Minutes]>;
}

export type MessageLevel = 'fatal' | 'error' | 'warning' | 'info' | 'debug';
export interface EngineMessage {
	level: MessageLevel;
	/** TaskJuggler message id. */
	id: string;
	/** No ANSI codes, no absolute paths. */
	text: string;
	file: WorkspacePath | null;
	line: number | null;
	column: number | null;
	scenario: string | null;
}

export interface Timings {
	writeFsMs: number;
	parseMs: number;
	scheduleMs: number;
	serializeMs: number;
	totalMs: number;
	/** Which run gave the result; absent from engines before the fast path. */
	path?: 'full' | 'fast';
	/** A full run with `retain`: copying the parsed project, and the size of the copy kept. */
	retainMs?: number;
	retainBytes?: number;
	/** A full run with `retain` whose project could not be copied: why (nothing is kept). */
	retainError?: string;
	/** A fast run: loading the kept copy, and applying the edits. */
	cloneMs?: number;
	applyMs?: number;
	/** A request with `fast` that ran in full: why. */
	fastFallback?: string;
	/**
	 * The engine's WebAssembly memory after the run, in bytes: the worker's high-water mark, since
	 * wasm memory never shrinks. The client replaces a worker that reaches its threshold
	 * (client.ts `recycleBytes`). Absent from engines that do not report it.
	 */
	memoryBytes?: number;
}

export interface SyntaxDocs {
	tjVersion: string;
	keywords: KeywordDoc[];
}
/** Filled from TaskJuggler's own keyword documentation. Phase 1 may extend it. */
export interface KeywordDoc {
	/** The keyword itself, e.g. "effort" or "dailymax"; `contexts` says where it is valid (e.g. "limits", "limits.resource", "limits.task"). */
	keyword: string;
	contexts: string[];
	syntax: string;
	summary: string;
	doc: string;
	scenarioSpecific: boolean;
	seeAlso: string[];
}

/**
 * How the client reacts to each kind (contract for the worker, T6):
 * - `boot`: the worker could not start (manifest, hash check, Ruby boot). Sent with no `revision`
 *   or `id` before `ready`; the engine goes to `failed` for good.
 * - `crash`: wasm traps, out-of-memory and anything else that leaves Ruby unusable must use this
 *   kind. The client terminates the worker and starts a new one.
 * - `internal`: a bridge exception confined to one request. With a `revision` or `id`, only that
 *   request fails and the worker keeps running; with neither, the client restarts the worker.
 * - `invalid-request`: the request itself was bad (e.g. `entry` not in `files`); as `internal`.
 * - `timeout`: produced by the client only.
 */
export type EngineErrorKind = 'boot' | 'crash' | 'internal' | 'timeout' | 'invalid-request';
export interface EngineError {
	kind: EngineErrorKind;
	message: string;
	detail?: string;
}

/** Main thread to worker (spec 3.2). */
export type ToWorker =
	| { type: 'schedule'; request: ScheduleRequest }
	| { type: 'syntax'; id: number }
	/** Only to the worker that makes reports (reports-client.ts; reports-protocol.ts). */
	| { type: 'reports'; id: number; request: ReportsRequest }
	| { type: 'report'; id: number; request: ReportRequest }
	/**
	 * Never posted by the current client: it keeps pending requests itself and sends one schedule
	 * at a time, so the worker may treat `cancel` as a no-op. A worker that does skip a request
	 * must still answer it, or the client waits until its reply timeout.
	 */
	| { type: 'cancel'; revision: Revision };

/** Worker to main thread (spec 3.2). */
export type FromWorker =
	| { type: 'ready'; versions: EngineVersions; bootMs: number }
	| { type: 'scheduled'; result: ScheduleResult }
	| { type: 'syntax'; id: number; result: SyntaxDocs }
	| { type: 'reports'; id: number; result: ReportsOpened }
	| { type: 'report'; id: number; result: ReportMade }
	/** `revision` or `id` names the request that failed; see EngineErrorKind for the rules. */
	| { type: 'failed'; revision?: Revision; id?: number; error: EngineError }
	/**
	 * The request the worker is running has advanced (engine/bridge/progress.rb), at most about
	 * once a second. Only sent while a request runs, and never answers anything:
	 * the client restarts its reply timeout on it (client.ts `timeoutMs`), so a slow run is not
	 * taken for a hung one. Added after spec 3.2; a client that does not know it ignores it.
	 */
	| { type: 'progress' };

export interface EngineVersions {
	tj: '3.8.4';
	tjCommit: string;
	rubyWasm: string;
	bundleHash: string;
}
