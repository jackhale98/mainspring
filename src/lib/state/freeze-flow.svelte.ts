// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The way through the freeze sheet (freeze-types.ts, steps 1 to 6), apart from the sheet itself: the date,
 * the tasks behind and their "Work left", the trial in the engine, and the edit. Nothing is written before
 * `confirm`. The app is behind `FreezeHost` (freeze-host.ts), so that the flow is tested without one.
 *
 * Loaded with the freeze screens, never by a first load: it brings the edits of the freeze with it.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { ScheduleResult } from '../../engine/protocol';
import { freezeStrings } from '../strings-freeze';
import { refusalStrings } from '../strings';
import { freezeOutcome, frozenTexts, planFreeze, withWorkLeft } from '../tjp/edit/freeze-plan';
import type { FreezeAsk, FreezeOutcome, FreezePlan, FrozenFiles } from '../tjp/edit/freeze-types';
import { isNoop, isRefused, type EditIntent, type Refused, type TaskId } from '../tjp/edit/types';
import type { WorkspaceSnapshot } from '../workspace/workspace';

const S = freezeStrings.sheet;

/** The schedule on screen with its text, which `planFreeze` asks for. */
export type FreezeBasis = Omit<FreezeAsk, 'day'>;
/** Why there is none: a run is coming, or the plan has errors. */
export type NoBasis = 'waiting' | 'errors';

export interface Written {
	readonly status: string;
	readonly reason?: string | undefined;
	readonly message?: string | undefined;
}

export interface FreezeHost {
	/** The schedule on screen; reactive. */
	basis(): FreezeBasis | NoBasis;
	/** The same once the text has been scheduled: after a change under the sheet. */
	settled(): Promise<FreezeBasis | NoBasis>;
	/** The engine's result for these files; null when there is none. */
	schedule(files: FrozenFiles, entry: string, signal: AbortSignal): Promise<ScheduleResult | null>;
	/** Whether the open plan's text is another than this one: changed since, or another plan's. */
	changedSince(was: WorkspaceSnapshot): boolean;
	/** Makes `path`, empty, unless it is there; false when it cannot. */
	ensureFile(path: string): boolean;
	dispatch(intent: EditIntent, label: string): Promise<Written>;
}

/** What the trial found, and what a yes writes. */
export interface Trial {
	readonly plan: FreezePlan;
	readonly intent: EditIntent;
	readonly basis: FreezeBasis;
	/** Null: the plan says all of it already. */
	readonly outcome: FreezeOutcome | null;
	/** Whether "Work left" of a task is changed with it: that task is not among the moved ones. */
	readonly ticked: boolean;
}

export class FreezeFlow {
	/** The last day that can be asked for: today in the plan's zone. */
	readonly last: string;
	/** The freeze date, `2026-01-21`. */
	day = $state('');
	/** The rows of "behind" that are to get their "Work left". */
	readonly ticked = new SvelteSet<TaskId>();
	/** "Work left" as the person typed it; else the row's own start. */
	readonly typed = new SvelteMap<TaskId, string>();
	view = $state<'form' | 'trying' | 'preview' | 'writing' | 'done'>('form');
	trial = $state.raw<Trial | null>(null);
	/** What stands in the way of the last trial or edit, in words. */
	problem = $state<string | null>(null);
	/** The row whose "Work left" cannot be read. */
	bad = $state<TaskId | null>(null);
	/** The text changed under the sheet, and it was tried again. */
	changed = $state(false);
	#run = 0;
	#abort: AbortController | null = null;
	#retried = false;
	readonly #host: FreezeHost;

	constructor(host: FreezeHost, last: string) {
		this.#host = host;
		this.last = last;
		this.day = last;
	}

	readonly #basis = $derived.by(() => this.#host.basis());
	/** Why the sheet has nothing to show yet. */
	readonly blocked = $derived(typeof this.#basis === 'string' ? this.#basis : null);
	/** A date after today, or none. */
	readonly late = $derived.by(() => this.day !== '' && this.day > this.last);

	/** What a freeze of the chosen day would write, or why not; null while that cannot be said. */
	readonly plan = $derived.by((): FreezePlan | Refused | null => {
		const basis = this.#basis;
		if (typeof basis === 'string' || this.day === '' || this.day > this.last) return null;
		return planFreeze({ ...basis, day: this.day });
	});

	setDay(day: string): void {
		this.day = day;
		this.problem = null;
		this.bad = null;
		this.changed = false;
	}

	tick(task: TaskId, on: boolean): void {
		if (on) this.ticked.add(task);
		else this.ticked.delete(task);
		if (this.bad === task) this.bad = null;
	}

	/** Typing a "Work left" ticks the row: that is what it is typed for. */
	type(task: TaskId, left: string): void {
		this.typed.set(task, left);
		this.ticked.add(task);
		if (this.bad === task) this.bad = null;
	}

	left(task: TaskId): string {
		const plan = this.plan;
		const row = plan?.status === 'ready' ? plan.behind.find((b) => b.task === task) : undefined;
		return this.typed.get(task) ?? row?.left ?? '';
	}

	/** Schedules what the freeze would write, and says what it would do. */
	async preview(): Promise<void> {
		const basis = this.#host.basis();
		if (typeof basis === 'string' || this.day === '' || this.late) return;
		await this.#try(basis);
	}

	async #try(basis: FreezeBasis): Promise<void> {
		this.problem = null;
		this.bad = null;
		this.trial = null;
		const ask: FreezeAsk = { ...basis, day: this.day };
		const plan = planFreeze(ask);
		if (plan.status !== 'ready') return this.#back(refusalOf(plan));
		const rows = plan.behind.filter((b) => b.blocked === null && this.ticked.has(b.task));
		let intent: EditIntent = plan.intent;
		if (rows.length > 0) {
			const left = new Map(rows.map((b) => [b.task, this.typed.get(b.task) ?? b.left]));
			const more = withWorkLeft(ask, plan, left);
			if (isRefused(more)) {
				const bad = more.reason === 'invalid-value' ? (more.affects?.[0] ?? null) : null;
				this.bad = bad;
				return this.#back(bad === null ? refusalOf(more) : null);
			}
			intent = more;
		}
		const texts = frozenTexts(ask.ws, ask.index, intent);
		if (isNoop(texts)) {
			this.trial = { plan, intent, basis, outcome: null, ticked: false };
			this.view = 'preview';
			return;
		}
		if (isRefused(texts)) return this.#back(refusalOf(texts));
		const run = ++this.#run;
		this.#abort = new AbortController();
		this.view = 'trying';
		const after = await this.#host.schedule(texts, ask.ws.entry, this.#abort.signal);
		if (run !== this.#run) return;
		if (!after) return this.#back(S.noRun);
		const changed = new Set(rows.map((b) => b.task));
		const outcome = freezeOutcome(basis.result, after, plan.scenario, changed);
		if (outcome.errors.length > 0 || !after.ok) {
			const names = outcome.errorTasks.map((t) => basis.index.tasks.get(t)?.name ?? t);
			const said = outcome.errors[0]?.text;
			const head = S.stops(freezeStrings.names(names));
			return this.#back(said ? `${head} ${said}` : head);
		}
		this.trial = { plan, intent, basis, outcome, ticked: rows.length > 0 };
		this.view = 'preview';
	}

	#back(problem: string | null): void {
		this.view = 'form';
		this.problem = problem;
	}

	/** Back to the form: the trial that runs is let go. */
	cancel(): void {
		this.#run++;
		this.#abort?.abort();
		this.#abort = null;
		this.trial = null;
		this.view = 'form';
	}

	/** Writes what the trial was of. */
	async confirm(): Promise<void> {
		const trial = this.trial;
		if (this.view !== 'preview' || !trial?.outcome) return;
		if (this.#host.changedSince(trial.basis.ws)) return this.#again();
		if (!this.#host.ensureFile(trial.plan.path)) return this.#back(S.failed);
		this.view = 'writing';
		const o = await this.#host.dispatch(trial.intent, freezeStrings.edit.freeze(dayText(this.day)));
		if (o.status === 'applied' || o.status === 'noop') this.view = 'done';
		else if (o.reason === 'target-changed') await this.#again();
		else this.#back(o.message ?? S.failed);
	}

	/** The text changed since the trial: once by itself from the start, then it is the person's turn. */
	async #again(): Promise<void> {
		this.changed = true;
		this.trial = null;
		if (this.#retried) return this.#back(null);
		this.#retried = true;
		const run = ++this.#run;
		this.view = 'trying';
		const basis = await this.#host.settled();
		if (run !== this.#run) return;
		if (typeof basis === 'string') return this.#back(null);
		await this.#try(basis);
	}

	/** The sheet goes: whatever still runs is let go. */
	dispose(): void {
		this.cancel();
	}
}

export const refusalOf = (r: Refused): string => refusalStrings[r.reason];

/** `2026-01-21` as people read it, with the year when it is not this one. */
export function dayText(day: string, now: Date = new Date(), locale?: string): string {
	const at = new Date(`${day}T00:00:00Z`);
	if (Number.isNaN(at.getTime())) return day;
	return new Intl.DateTimeFormat(locale, {
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
		...(at.getUTCFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
	}).format(at);
}
