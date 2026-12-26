// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The Reports view's session (ADR-0031): its own engine worker, what that has read, and the reports made
 * so far. Kept while the app runs; the view's component goes and comes. Loaded with the view.
 *
 * A report is of one state of the plan: its text, the scenario on screen, and the costs and length the
 * ready-made ones are fitted to (`ReportsPlan.key`). When the plan moves on, what is shown stays as it is
 * and says so (`stale`); a report changes under nobody's eyes. Coming back to the view brings it up to date.
 * Another plan, also the same one opened again, starts from nothing (`forget`).
 *
 * One thing at a time is made, and the newest wish wins: an older one is not begun, and the engine cannot be interrupted, so cancelling
 * ends the worker, and the next wish starts one. The worker also ends a while after the view is left:
 * it holds a second TaskJuggler in memory.
 */
import { EngineRequestError } from '../../engine/client';
import type { EngineMessage, ScheduleRequest } from '../../engine/protocol';
import { createReportsClient, type ReportsClient } from '../../engine/reports-client';
import type {
	ReportFile,
	ReportFormat,
	ReportInfo,
	ReportMade,
} from '../../engine/reports-protocol';
import { hasPageOf } from '../reports/file';
import { readyText, type ReadyOptions } from '../reports/ready';

/** What the reports are made of. */
export interface ReportsPlan {
	/** Another key is another state of the plan. */
	readonly key: string;
	/** This opening of a plan: nothing chosen or made for one is another's. */
	readonly plan: string;
	readonly request: () => ScheduleRequest;
	readonly ready: ReadyOptions;
}

export interface ReportsProblem {
	readonly kind: 'plan' | 'report' | 'engine';
	/** The report it is about; null: about all of them. */
	readonly report: string | null;
	/** TaskJuggler's own words, where it said something. */
	readonly message: string | null;
}

/** How long the worker is kept after the view has gone. */
const KEEP_MS = 30_000;

export class ReportsSession {
	/** The plan's own reports and then the ready-made ones; null until TaskJuggler has read the plan. */
	reports = $state.raw<readonly ReportInfo[] | null>(null);
	/** The names no other report of the plan can have. */
	names = $state.raw<readonly string[]>([]);
	/** The report on screen, by id, or 'calendar'; null for the list on a phone. */
	chosen = $state<string | null>(null);
	/** What is being made, and since when (`performance.now()`). */
	making = $state.raw<{ readonly id: string; readonly since: number } | null>(null);
	problem = $state.raw<ReportsProblem | null>(null);
	/** The files made so far, by report. */
	made = $state.raw<ReadonlyMap<string, readonly ReportFile[]>>(new Map());
	/** The state of the plan `reports` and `made` are of. */
	key = $state<string | null>(null);
	/** The opening of a plan they are of. */
	of = $state<string | null>(null);

	#plan: ReportsPlan | null = null;
	#client: ReportsClient | null = null;
	#opened: Promise<boolean> | null = null;
	/** Why TaskJuggler takes no reports from the plan as it is. */
	#refused: ReportsProblem | null = null;
	/** The reports before the plan is read again: what one is called and gives rarely changes. */
	#was: readonly ReportInfo[] = [];
	/** Grows with every wish; an answer to an older one is only kept, not waited for. */
	#wish = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	readonly #create: () => ReportsClient;

	constructor(create: () => ReportsClient = () => createReportsClient()) {
		this.#create = create;
	}

	/** The view is on screen with this plan: reads it, if it has not been read as it is now. */
	enter(plan: ReportsPlan): void {
		clearTimeout(this.#timer);
		if (this.of !== plan.plan) this.forget();
		if (this.key !== plan.key) this.update(plan);
		// The worker was let go, or did not start, before it had read the plan.
		else if (this.reports === null) void this.#open();
	}

	/** Another plan is open: nothing of the last one may be seen or saved under its name. */
	forget(): void {
		// The worker reads the next plan, unless it is busy with a report nobody waits for now.
		if (this.making) this.close();
		this.#wish++;
		this.#opened = null;
		this.#plan = null;
		this.#refused = null;
		this.#was = [];
		this.of = this.key = this.chosen = this.reports = this.problem = null;
		this.names = [];
		this.made = new Map();
	}

	/** Drops what was made and reads the plan as it is now; the report on screen is made again. */
	update(plan: ReportsPlan): void {
		this.#wish++;
		this.#plan = plan;
		this.key = plan.key;
		this.of = plan.plan;
		this.#was = this.reports ?? this.#was;
		this.reports = null;
		this.made = new Map();
		this.making = null;
		this.problem = null;
		this.#opened = null;
		void this.#open();
	}

	leave(): void {
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => this.close(), KEEP_MS);
	}

	/**
	 * Gives up the report that is being made. The engine cannot be interrupted, so its worker ends; while
	 * it still reads the plan it goes on, since the list of the plan's reports comes from that.
	 */
	cancel(): void {
		if (this.reports !== null) return this.close();
		this.#wish++;
		this.making = null;
	}

	/** Ends the worker. What was made stays. */
	close(): void {
		clearTimeout(this.#timer);
		this.#wish++;
		this.making = null;
		this.#opened = null;
		this.#client?.dispose();
		this.#client = null;
	}

	info(id: string): ReportInfo | null {
		return (this.reports ?? this.#was).find((r) => r.id === id) ?? null;
	}

	file(id: string, format: ReportFormat): ReportFile | null {
		return this.made.get(id)?.find((f) => f.format === format) ?? null;
	}

	/**
	 * Makes a report in these formats, unless they are there already. True when they are there; false when
	 * it could not be made (`problem`), was cancelled, or another wish came after it; also for the page of
	 * a report that has none, which only TaskJuggler's reading of the plan tells.
	 */
	async make(id: string, formats: readonly ReportFormat[]): Promise<boolean> {
		const missing = formats.filter((f) => !this.file(id, f));
		// What is being made for another one, a download say, goes on.
		if (missing.length === 0) return true;
		const wish = ++this.#wish;
		const before = this.reports === null ? this.info(id) : null;
		this.problem = null;
		this.making = { id, since: performance.now() };
		const key = this.key;
		let made: ReportMade | null = null;
		let problem: ReportsProblem | null = null;
		const open = await this.#open();
		if (wish !== this.#wish) return false;
		if (open) {
			const now = this.#same(before);
			if (now !== null && now !== id) {
				id = now;
				this.making = { ...this.making, id };
			}
			const info = this.info(id);
			const none = !info || (missing.includes('html') && !hasPageOf(info));
			if (none) {
				this.making = null;
				return false;
			}
			try {
				made = (await this.#client?.make({ report: id, formats: missing })) ?? null;
				if (made && made.files.length === 0)
					problem = { kind: 'report', report: id, message: firstError(made.messages) };
			} catch (e) {
				problem = this.#broken(e);
			}
		} else problem = this.#refused;
		if (made && key === this.key)
			this.made = new Map(this.made).set(id, [...(this.made.get(id) ?? []), ...made.files]);
		if (wish !== this.#wish) return false;
		this.making = null;
		if (problem) this.problem = problem;
		return missing.every((f) => this.file(id, f));
	}

	/**
	 * The id a report of the plan has now. TaskJuggler numbers those without one by their place, so
	 * another report before it in the text takes its id over; its name stays.
	 */
	#same(before: ReportInfo | null | undefined): string | null {
		if (!before || before.extra) return null;
		return this.reports?.find((r) => !r.extra && r.name === before.name)?.id ?? null;
	}

	/** Reads the plan in the worker, once for each state of it; false when there are no reports to be had. */
	#open(): Promise<boolean> {
		return (this.#opened ??= this.#read());
	}

	async #read(): Promise<boolean> {
		const plan = this.#plan;
		this.#refused = null;
		if (!plan) return false;
		if (!this.#client || this.#client.ended) this.#client = this.#create();
		const client = this.#client;
		const { files, entry } = plan.request();
		try {
			const opened = await client.open({ files, entry, extra: readyText(plan.ready) });
			if (plan !== this.#plan || client !== this.#client) return false;
			if (opened.ok) {
				this.reports = opened.reports;
				this.names = opened.names;
				this.chosen = this.#same(this.#was.find((r) => r.id === this.chosen)) ?? this.chosen;
			} else this.#refused = { kind: 'plan', report: null, message: firstError(opened.messages) };
			this.problem = this.#refused;
			return opened.ok;
		} catch (e) {
			if (plan !== this.#plan || client !== this.#client) return false;
			this.problem = this.#refused = this.#broken(e);
			return false;
		}
	}

	/** The worker is gone or refused: the next wish starts over with a new one. */
	#broken(e: unknown): ReportsProblem {
		console.error('the reports worker failed', e);
		this.#opened = null;
		if (this.#client?.ended) this.#client = null;
		return {
			kind: 'engine',
			report: null,
			message: e instanceof EngineRequestError ? e.message : null,
		};
	}
}

function firstError(messages: readonly EngineMessage[]): string | null {
	const m = messages.find((x) => x.level === 'fatal' || x.level === 'error') ?? null;
	return m?.text ?? null;
}

export const reportsSession = new ReportsSession();
