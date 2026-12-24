// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The import from Microsoft Project (phase-5.md, release 7): what the three steps hand on.
 *
 * `MspProject` is what the file says, typed but not yet interpreted (read.ts). Names of fields follow
 * Microsoft's "Project XML Data Interchange Schema Reference". Times are **wall minutes**: minutes since
 * 1970-01-01T00:00 of the clock on the wall, as the file has no time zone; durations are in minutes.
 * A value the file leaves out or that does not read is null.
 */
import type { TaskId } from '../../tjp/index';
import type { WorkspacePath } from '../../workspace/paths';

/** Minutes since 1970-01-01T00:00 on the wall clock. */
export type Wall = number;

/** Working hours of a day: ascending, disjoint `[from, to)` in minutes since midnight. */
export type Hours = readonly (readonly [from: number, to: number])[];

/** Days (since 1970-01-01, the last included) with hours of their own; none for days off. */
export interface MspException {
	readonly name: string;
	readonly from: number;
	readonly to: number;
	readonly hours: Hours;
}

export interface MspCalendar {
	readonly uid: number | null;
	readonly name: string;
	readonly baseUid: number | null;
	/** By weekday, 0 for Sunday; null for a day it takes from its base. Hours may go on past 24:00. */
	readonly week: readonly (Hours | null)[];
	/** Ascending and disjoint; those that repeat are written out. */
	readonly exceptions: readonly MspException[];
	/** It has weeks with other hours for a time (`WorkWeeks`). */
	readonly workWeeks: boolean;
}

export type LinkType = 'ff' | 'fs' | 'sf' | 'ss';

export interface MspLink {
	readonly uid: number | null;
	readonly type: LinkType;
	/** Minutes, or percent of the predecessor's duration. */
	readonly lag: number;
	readonly percent: boolean;
	/** Counted day and night. */
	readonly elapsed: boolean;
	readonly crossProject: boolean;
}

export interface MspBaseline {
	readonly number: number;
	readonly start: Wall | null;
	readonly finish: Wall | null;
	readonly cost: number | null;
}

export interface MspActual {
	readonly start: Wall | null;
	readonly finish: Wall | null;
	readonly work: number | null;
}

/** A cost of a task beside its people's work. */
export interface MspCost {
	readonly amount: number;
	/** `FixedCostAccrual` 1, 2 and 3, as `PjAccrueAt` has them; spread over the task without one. */
	readonly when: 'start' | 'end' | 'spread';
}

export interface MspTask {
	readonly uid: number | null;
	readonly id: number | null;
	readonly name: string;
	/** It stands for the project: row 0 of the file. */
	readonly whole: boolean;
	readonly level: number;
	readonly isNull: boolean;
	readonly active: boolean;
	/** From another file: a stand-in for a task there, or a project inserted here. */
	readonly external: boolean;
	readonly subproject: boolean;
	readonly milestone: boolean;
	/** `Type` 1: its people do not change how long it takes. */
	readonly fixedDuration: boolean;
	readonly manual: boolean;
	/** Its own when it is planned by hand, else Project's. */
	readonly start: Wall | null;
	readonly finish: Wall | null;
	readonly duration: number | null;
	readonly elapsed: boolean;
	readonly work: number | null;
	/** `ConstraintType`, 0 to 7. */
	readonly constraint: number;
	readonly constraintDate: Wall | null;
	readonly deadline: Wall | null;
	readonly priority: number | null;
	readonly percent: number | null;
	/** What was done, for a task that has begun. */
	readonly actual: MspActual | null;
	readonly notes: string;
	/** `FixedCost`, which the file has in hundredths, in the plan's currency; null for none. */
	readonly fixedCost: MspCost | null;
	/** A calendar of its own (`CalendarUID`), or null. */
	readonly calendarUid: number | null;
	readonly links: readonly MspLink[];
	readonly baselines: readonly MspBaseline[];
	readonly extras: readonly MspExtra[];
	/** Ids of the custom fields it has a value for. */
	readonly fields: readonly number[];
}

/** Things a task or person has that a plan does not say; each becomes a note. */
export type MspExtra =
	| 'contact'
	| 'cost'
	| 'hyperlink'
	| 'leveling-delay'
	| 'person-notes'
	| 'person-group'
	| 'rates'
	| 'availability';

export interface MspResource {
	readonly uid: number | null;
	readonly id: number | null;
	readonly name: string;
	readonly isNull: boolean;
	readonly kind: 'work' | 'material' | 'cost';
	readonly email: string;
	/** Per hour. */
	readonly rate: number | null;
	/** Those of the first time they are there when the file has none for today. */
	readonly maxUnits: number | null;
	/** When they are there first, if the file says. */
	readonly from: Wall | null;
	readonly calendarUid: number | null;
	readonly extras: readonly MspExtra[];
	readonly fields: readonly number[];
}

export interface MspAssignment {
	readonly taskUid: number | null;
	readonly resourceUid: number | null;
	readonly units: number | null;
	/** From its timephased data where the file has no `Work`. */
	readonly work: number | null;
	readonly overtime: boolean;
	/** Its work is not spread evenly (`WorkContour`). */
	readonly contour: boolean;
	readonly delay: boolean;
	readonly notes: boolean;
	/** Times without work between times with work, that the file says itself. */
	readonly gaps: readonly (readonly [from: Wall, to: Wall])[];
	readonly fields: readonly number[];
}

export interface MspProject {
	readonly title: string;
	/** The project itself has notes. */
	readonly notes: boolean;
	readonly start: Wall | null;
	readonly finish: Wall | null;
	readonly status: Wall | null;
	/** When it was last saved, else made. */
	readonly saved: Wall | null;
	readonly fromFinish: boolean;
	readonly minutesPerDay: number | null;
	readonly currency: string;
	readonly calendarUid: number | null;
	readonly calendars: readonly MspCalendar[];
	readonly tasks: readonly MspTask[];
	readonly resources: readonly MspResource[];
	readonly assignments: readonly MspAssignment[];
	/** The custom fields' names by id. */
	readonly fieldNames: ReadonlyMap<number, string>;
	/** Exceptions left out as the file has too many. */
	readonly lostExceptions: number;
}

export type ReadResult =
	| { readonly ok: true; readonly project: MspProject }
	| {
			readonly ok: false;
			readonly reason: 'mpp' | 'not-xml' | 'not-project' | 'cut-off' | 'empty';
	  };

/** What was not taken over, or not as it was. The view has a sentence for each (T32). */
export type NoteKind =
	// Tasks
	| 'inactive'
	| 'external-task'
	| 'subproject'
	| 'unnamed'
	| 'outline-depth'
	| 'duplicate-uid'
	| 'no-duration'
	| 'long-milestone'
	| 'split'
	| 'task-calendar'
	| 'group-people'
	| 'milestone-people'
	| 'group-constraint'
	| 'group-priority'
	| 'manual-summary'
	| 'actuals'
	| 'unused-work'
	| 'too-long'
	| 'rounded'
	// Dates
	| 'scheduled-from-finish'
	| 'date-covered'
	| 'date-in-group'
	| 'date-range'
	| 'fixed-start'
	| 'fixed-finish'
	| 'finish-no-earlier'
	| 'late-as-possible'
	// Links
	| 'lead'
	| 'percent-lag'
	| 'start-to-finish'
	| 'finish-to-finish'
	| 'link-group'
	| 'group-start'
	| 'link-twice'
	| 'link-loop'
	| 'long-chain'
	| 'link-lost'
	| 'link-external'
	| 'long-lag'
	// People and their work
	| 'material'
	| 'cost-resource'
	| 'material-use'
	| 'assignment-lost'
	| 'over-units'
	| 'no-units'
	| 'uneven-work'
	| 'overtime'
	| 'contour'
	| 'assignment-delay'
	| 'assignment-notes'
	| 'person-never-works'
	| 'cost-spread'
	// Calendars
	| 'no-working-time'
	| 'extra-working-time'
	| 'changed-hours'
	| 'work-weeks'
	| 'works-on-holiday'
	| 'too-many-exceptions'
	// What else the file has
	| 'custom-field'
	| 'project-notes'
	| MspExtra;

export interface ImportNote {
	readonly kind: NoteKind;
	readonly count: number;
	/** The first `MAX_NAMES` of those counted: tasks, people, calendars or fields, `"A > B"` for a link. */
	readonly names: readonly string[];
}

export interface ImportedDates {
	readonly task: TaskId;
	readonly name: string;
	/** Project's own, as UTC instants: `2026-03-02T07:00Z`. */
	readonly start: string;
	readonly end: string;
	/** Whose time it takes when not the project's: its people's hours, or all day and night. */
	readonly by?: 'people' | 'clock';
}

export interface Imported {
	readonly name: string;
	readonly entry: WorkspacePath;
	/** The plan, and its baselines file when it has any. */
	readonly files: ReadonlyMap<WorkspacePath, string>;
	readonly notes: readonly ImportNote[];
	/** How many of the file's tasks and people are in the plan. */
	readonly tasks: number;
	readonly people: number;
	readonly dates: readonly ImportedDates[];
}

/** Why there is no plan. The last three are the page's: past its limit, not readable, the worker stopped. */
export type ImportFailure =
	| Extract<ReadResult, { ok: false }>['reason']
	| 'too-large'
	| 'plan-too-large'
	| 'unreadable'
	| 'failed';

/** To the import's worker (import-worker.ts). */
export interface ImportRequest {
	readonly bytes: ArrayBuffer;
	/** The time zone the file's dates are in, which it does not say itself. */
	readonly zone: string | null;
}

/** From it. */
export type ImportAnswer =
	| { readonly ok: true; readonly plan: Imported }
	| { readonly ok: false; readonly reason: Extract<ReadResult, { ok: false }>['reason'] };
