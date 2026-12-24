// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The size that goes with what a person says is left (ADR-0024, "What the form asks"), and the days they
 * worked as dates of a `booking`. The app writes a size and the engine schedules it; nothing here does.
 *
 * **Work left** counts from the day of the reply. A task without records is planned as if everything went
 * to plan until then, so its effort is the part booked up to that day, also past its end, plus what is
 * left. A task with records counts those: TaskJuggler plans the rest after the status date.
 */
import type { Minutes, TaskScenarioResult } from '../../engine/protocol';
import { dayOf, midnightOf } from '../gantt/ticks';
import type { TaskFacts } from '../gantt/intents-facts';
import { durationMinutes, unitMinutes } from '../schedule/duration-text';
import { recordable, recordedDates, recordText, type RecordRefusal } from '../tracking/record';
import { nowOf } from '../work/items';
import type { AskSource } from './ask';
import { dayText } from './form';
import type { Amount, Day } from './types';

export type Span = readonly [start: Minutes, end: Minutes];

const overlap = (a: readonly Span[], b: readonly Span[]): Minutes => {
	let sum = 0;
	for (const [s, e] of a)
		for (const [t, f] of b) sum += Math.max(0, Math.min(e, f) - Math.max(s, t));
	return sum;
};

/** When the person can work, in the scenario shown. */
export const workingOf = (s: AskSource, person: string): readonly Span[] =>
	s.result.resources.find((r) => r.id === person)?.scenarios[s.scenario]?.workingTime ??
	s.result.project?.workingTime ??
	[];

const efficiencyOf = (s: AskSource, person: string): number =>
	s.result.resources.find((x) => x.id === person)?.scenarios[s.scenario]?.efficiency ?? 1;

/** The work a person can do in `spans`, as effort in minutes. */
const workIn = (s: AskSource, person: string, spans: readonly Span[]): number =>
	overlap(spans, workingOf(s, person)) * efficiencyOf(s, person);

const MIN_CHANGE = 0.02;

/**
 * The part of a task's work the schedule has before `at`, from what is booked: leave and limits count.
 * More than 1 past its end: until then the task has to go on, as fast as it did.
 */
function partBefore(s: AskSource, f: TaskFacts, at: Minutes): number | null {
	const [start, end] = [f.s?.start ?? 0, f.s?.end ?? 0];
	let [before, all] = [0, 0];
	for (const b of s.result.bookings) {
		if (b.task !== f.id || b.scenario !== s.scenario) continue;
		const of = efficiencyOf(s, b.resource);
		const booked = overlap(b.intervals, [[start, end]]) * of;
		all += booked;
		before += overlap(b.intervals, [[start, at]]) * of;
		const could = at > end ? workIn(s, b.resource, [[start, end]]) : 0;
		if (could > 0) before += (booked * workIn(s, b.resource, [[end, at]])) / could;
	}
	return all > 0 ? before / all : null;
}

type Records = TaskScenarioResult['recorded'];

/**
 * The hours worked in the task's records, which are kept in `scenario`: a record spans nights and days
 * off as it is written (`TaskScenarioResult.recorded`), and what was booked in it is the work, also out
 * of hours.
 */
export function workedIn(s: AskSource, task: string, scenario: string, recorded: Records): Records {
	return recorded.map(({ resource, intervals }) => ({
		resource,
		intervals: s.result.bookings
			.filter((b) => b.task === task && b.resource === resource && b.scenario === scenario)
			.flatMap((b) => b.intervals)
			.flatMap(([from, to]) =>
				intervals
					.map(([a, z]): [Minutes, Minutes] => [Math.max(a, from), Math.min(z, to)])
					.filter(([a, z]) => a < z),
			),
	}));
}

/**
 * The effort for `left` more work at `at`, as text; null when it is the task's own, or none can be given.
 * `worked`: the hours of the task's records (`workedIn`); `days`: recorded in the same edit.
 */
export function effortFor(
	s: AskSource,
	f: TaskFacts & { readonly s: TaskScenarioResult },
	left: Amount,
	at: Minutes,
	worked: Records,
	days: { readonly person: string; readonly spans: readonly Span[] } | null,
): string | null {
	const p = s.result.project;
	const z = f.sizing;
	const { start, end } = f.s;
	if (!p || z?.attr !== 'effort' || z.amount === null || z.unit === null) return null;
	const old = durationMinutes(z.amount, z.unit, p, 'effort');
	const more = durationMinutes(left.amount, left.unit, p, 'effort');
	const per = unitMinutes(z.unit, p, 'effort');
	const day = unitMinutes('d', p, 'effort');
	if (!old || more === null || !per || !day || start === null || end === null) return null;
	let done = 0;
	if (days || worked.length > 0) {
		for (const r of worked) {
			// The days recorded in the same edit take the place of what a freeze has for them.
			const again = days?.person === r.resource ? overlap(r.intervals, days.spans) : 0;
			const all = r.intervals.reduce((sum, [from, to]) => sum + to - from, 0);
			done += (all - again) * efficiencyOf(s, r.resource);
		}
		if (days) done += workIn(s, days.person, days.spans);
	} else if (at > start) {
		const part = partBefore(s, f, Math.min(at, nowOf(p)));
		if (part === null) return null;
		done = old * part;
	}
	const total = done + more;
	if (total <= 0 || Math.abs(total - old) < old * MIN_CHANGE) return null;
	const n = total / per;
	const amount = z.unit === 'min' ? Math.round(n) : Math.round(n * 10) / 10;
	// A tenth of a month is two days: what the unit is too coarse for is written in days.
	const [n2, unit] =
		Math.abs(amount * per - total) > day / 10
			? [Math.round((total / day) * 10) / 10, 'd']
			: [amount, z.unit];
	return n2 > 0 && !(n2 === z.amount && unit === z.unit) ? `${n2}${unit}` : null;
}

export interface Booked {
	/** The dates of a `booking`, as the plan writes them. */
	readonly dates: ReadonlyArray<{ readonly start: string; readonly end: string }>;
	readonly spans: readonly Span[];
	/** "Dec 14 – Dec 16", one for each. */
	readonly texts: readonly string[];
	/** Some of the days are left out, for the first of these reasons. */
	readonly left: RecordRefusal | null;
}

/**
 * The days a person says they worked, without those with a record of theirs (`recorded`, of any task), nor,
 * without a word, those that are frozen for this very task (`kept`).
 */
export function bookedDays(
	s: AskSource,
	days: ReadonlyArray<readonly [Day, Day]>,
	recorded: readonly Span[],
	working: readonly Span[],
	kept: (day: Span) => boolean = () => false,
): Booked {
	const p = s.result.project;
	const range = p && recordable(p, s.cal);
	const dates: Array<{ start: string; end: string }> = [];
	const spans: Span[] = [];
	const texts: string[] = [];
	let left: RecordRefusal | null = p && range ? null : 'after-status';
	if (!p || !range) return { dates, spans, texts, left };
	const last = Math.min(range.until, nowOf(p));
	const free: Array<[Day, Day]> = [];
	const [begin, finish] = [dayOf(s.cal, 0), dayOf(s.cal, last)];
	for (const [from, to] of days) {
		if (from < begin) left ??= 'before-plan';
		if (to > finish) left ??= 'after-status';
		// A reply can say any day: only those of the plan are looked at.
		for (let d = Math.max(from, begin); d <= Math.min(to, finish + 1); d++) {
			const [a, b] = [midnightOf(s.cal, d), midnightOf(s.cal, d + 1)];
			if (a >= last) {
				left ??= 'after-status';
				break;
			}
			if (recorded.some(([x, y]) => x < b && a < y)) {
				left ??= 'recorded';
				continue;
			}
			if (kept([a, b])) continue;
			const run = free.at(-1);
			if (run && run[1] === d - 1) run[1] = d;
			else free.push([d, d]);
		}
	}
	for (const [from, to] of free) {
		const form = { from: dayText(from), to: dayText(to), fromTime: '', toTime: '' };
		const r = recordedDates(form, p, s.cal, [], working);
		if (typeof r === 'string') {
			left ??= r;
			continue;
		}
		dates.push(r);
		const [a, b] = [midnightOf(s.cal, from), midnightOf(s.cal, to + 1)];
		spans.push([Math.max(0, a), Math.min(last, b)]);
		// Work on the status date's own day ends at that time; the day is what is said.
		texts.push(recordText(s.cal, a, b));
	}
	return { dates, spans, texts, left };
}
