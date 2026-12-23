// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The project finish date (phase-1.md 6.8 and 8.2): the latest task end in the shown scenario of a
 * schedule result, and which scenario that is (phase-5.md 5.5).
 *
 * Read from the engine's result only; nothing here schedules. Dates stay integer minutes since
 * the project start (ADR-0002 #4); `date` is the same instant as ISO 8601 UTC and exists for
 * display with `Intl` (`formatFinish`). The delta against an earlier finish compares instants,
 * so it stays right when the project start moved between the two results.
 */
import type { Minutes, Revision, ScheduleResult } from '../../engine/protocol';

export interface Finish {
	/** Minutes since `projectStart`; what views compute with. */
	readonly minutes: Minutes;
	/** The same instant as ISO 8601 UTC (`2026-03-02T17:00:00Z`), for display only. */
	readonly date: string;
	/** The scenario the finish was read from. */
	readonly scenario: string;
	/** ProjectInfo.start of the result (ISO 8601 UTC). */
	readonly projectStart: string;
	/** The plan's time zone as written; null means UTC for display. */
	readonly timezone: string | null;
	/** Minutes later (positive) or earlier (negative) than the previous finish; null without one. */
	readonly delta: Minutes | null;
	readonly revision: Revision;
}

const MINUTE_MS = 60_000;

/**
 * A result with the scenario the person chose to see. It goes with the result, so that everything drawn
 * from one result is of one scenario, and what is kept per result is made again after a switch. Only
 * the schedule runner sets it (`ScheduleRunner.show`).
 */
export interface ShownResult extends ScheduleResult {
	readonly shown?: string;
}

/** `r` as it shows `scenario`; the same object when it does already. */
export function showing(r: ShownResult, scenario: string | null): ShownResult {
	if ((r.shown ?? null) === scenario) return r;
	const { shown: _was, ...rest } = r;
	return scenario === null ? rest : { ...rest, shown: scenario };
}

/** The scenario on screen: the person's choice while it is active in this result, else the plan's own. */
export function shownScenario(r: ShownResult): string | null {
	const chosen = r.shown;
	const there =
		chosen !== undefined && r.project?.scenarios.some((s) => s.active && s.id === chosen);
	return there ? chosen : finishScenario(r);
}

/**
 * The first active scenario in declaration pre-order, which is the top active one, or null. What others
 * read (a commit message) uses it: a choice in one browser does not change that.
 */
export function finishScenario(r: ScheduleResult): string | null {
	return r.project?.scenarios.find((s) => s.active)?.id ?? null;
}

/** Latest end over the scheduled tasks of a scenario, the shown one by default; null if none is scheduled. */
export function finishMinutes(
	r: ScheduleResult,
	scenario: string | null = shownScenario(r),
): Minutes | null {
	if (scenario === null) return null;
	let max: Minutes | null = null;
	for (const t of r.tasks) {
		const s = t.scenarios[scenario];
		if (!s || !s.scheduled || s.end === null) continue;
		if (max === null || s.end > max) max = s.end;
	}
	return max;
}

/** ISO 8601 UTC of `minutes` after `start`, without milliseconds (the protocol's style). */
export function isoAt(start: string, minutes: Minutes): string {
	return new Date(Date.parse(start) + minutes * MINUTE_MS).toISOString().replace('.000Z', 'Z');
}

/** Minutes from `a` to `b`, as instants. */
export function finishDelta(a: Finish, b: Finish): Minutes {
	if (a.projectStart === b.projectStart) return b.minutes - a.minutes;
	const shift = (Date.parse(b.projectStart) - Date.parse(a.projectStart)) / MINUTE_MS;
	return b.minutes - a.minutes + shift;
}

/** The finish of a result, with the delta against `previous` (an earlier result's finish). */
export function finishOf(r: ScheduleResult, previous: Finish | null = null): Finish | null {
	const scenario = shownScenario(r);
	const minutes = finishMinutes(r, scenario);
	if (minutes === null || scenario === null || r.project === null) return null;
	const start = r.project.start;
	const base = {
		minutes,
		date: isoAt(start, minutes),
		scenario,
		projectStart: start,
		timezone: r.project.timezone,
		revision: r.revision,
	};
	return {
		...base,
		// Another scenario's finish is not a change of this one.
		delta: previous?.scenario !== scenario ? null : finishDelta(previous, { ...base, delta: null }),
	};
}

/**
 * The finish date for display, in the project's time zone (UTC when unset, or when `Intl` does
 * not know the zone). `options` defaults to a medium date and a short time.
 */
export function formatFinish(
	f: Finish,
	locales?: string | readonly string[],
	options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
): string {
	const at = new Date(Date.parse(f.date));
	const list = typeof locales === 'string' ? locales : locales ? [...locales] : undefined;
	try {
		return new Intl.DateTimeFormat(list, { ...options, timeZone: f.timezone ?? 'UTC' }).format(at);
	} catch (error) {
		if (!(error instanceof RangeError)) throw error;
		return new Intl.DateTimeFormat(list, { ...options, timeZone: 'UTC' }).format(at);
	}
}
