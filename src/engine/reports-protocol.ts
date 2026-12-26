// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * TaskJuggler's own reports (ADR-0031; phase-5 release 12, T57): what a page asks of the worker that
 * makes them and what it gets back. A second engine worker does this (reports-client.ts), so a
 * long report never holds up a schedule, and cancelling one ends that worker only.
 *
 * The order is: `reports` opens a plan (it is parsed and scheduled once and kept) and lists its
 * reports; each `report` then makes one, for its own time only. Another `reports` replaces the
 * plan. A plan with errors opens with `ok: false`, no reports and TaskJuggler's messages.
 *
 * Nothing here is computed by the app: the texts are what TaskJuggler writes (engine/bridge/
 * reports.rb says which three settings differ from a plain tj3 run).
 */
import type { EngineMessage, ScheduleOptions, WorkspacePath } from './protocol';

export interface ReportsRequest {
	/** Full workspace text and the .tjp to run, as in a ScheduleRequest. */
	readonly files: Readonly<Record<WorkspacePath, string>>;
	readonly entry: WorkspacePath;
	readonly options?: ScheduleOptions;
	/**
	 * Ready-made report definitions, read after the plan like a second file on the command line. The
	 * plan's text does not have them. An error in them fails the request as one of the plan's would.
	 */
	readonly extra?: string;
}

/**
 * How TaskJuggler writes a report. Any table or text report can be asked for as `html`, and any
 * table as `csv`, whatever its definition says; the others only where the definition names them.
 */
export type ReportFormat = 'html' | 'csv' | 'iCal' | 'mspxml' | 'niku' | 'tjp' | 'ctags';

/** A report native tj3 would write a file for: it has a format and a file name. */
export interface ReportInfo {
	/** TaskJuggler's full id; a definition without one gets `report1` and so on. */
	readonly id: string;
	/** The file's name without its ending, often what a person reads: "Overview". */
	readonly name: string;
	readonly title: string | null;
	/** TaskJuggler's type: `taskreport`, `resourcereport`, `accountreport`, `textreport`, `iCal`, ... */
	readonly kind: string;
	readonly formats: readonly ReportFormat[];
	/** From `ReportsRequest.extra`, so `file` and `line` are null. */
	readonly extra: boolean;
	readonly file: WorkspacePath | null;
	readonly line: number | null;
}

export interface ReportsOpened {
	readonly ok: boolean;
	/** In the plan's order. */
	readonly reports: readonly ReportInfo[];
	/** Of all the plan's own reports, also those that write no file: TaskJuggler refuses a second one of a name. */
	readonly names: readonly string[];
	readonly messages: readonly EngineMessage[];
	readonly ms: number;
}

export interface ReportRequest {
	/** `ReportInfo.id`. */
	readonly report: string;
	/** Absent: the definition's own. */
	readonly formats?: readonly ReportFormat[];
}

export interface ReportFile {
	/** With its ending: "Overview.html". */
	readonly name: string;
	readonly format: ReportFormat;
	/**
	 * An `html` text is one page with its stylesheet and without scripts of TaskJuggler's own. It can
	 * hold any HTML the plan's author wrote: show it only through lib/reports/page.ts.
	 */
	readonly text: string;
}

export interface ReportMade {
	/** Empty when TaskJuggler could not write it; `messages` then say why. */
	readonly files: readonly ReportFile[];
	/** Of this report alone. */
	readonly messages: readonly EngineMessage[];
	readonly ms: number;
}
