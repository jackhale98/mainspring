// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The days a person says they worked, as an offer of a reply's review (review.ts): whole days as `booking`s,
 * without those with a record of the person already. On a frozen day (ADR-0029) they take the place of what
 * the freeze has for the person (tracking/frozen-days.ts). That leaves the other task with work to do after
 * the status date, so the offer names it and starts unticked; and it is none where the plan would stop
 * (tracking/frozen-stop.ts), as work after one of the two tasks has begun.
 */
import type { TaskFacts } from '../gantt/intents-facts';
import { refusalMessage } from '../gantt/intents-check';
import { formatMinutes, midnightOf } from '../gantt/ticks';
import { trackingStrings } from '../strings-tracking';
import { bookingScenario } from '../tjp/edit/bookings-checks';
import { topScenario } from '../tjp/edit/dep-graph';
import type { IntentOf } from '../tjp/edit/types';
import type { ResourceId, TaskId } from '../tjp/index';
import { hasFrozen, recordSteps, replaced, workOf } from '../tracking/frozen-days';
import { common, stopOf } from '../tracking/frozen-stop';
import { recordScenario } from '../tracking/lines';
import { offer, type Offer, type ReviewSource } from './review-offer';
import { bookedDays, workingOf, type Span } from './review-size';
import type { Answer } from './types';

export interface Who {
	readonly id: ResourceId | null;
	readonly name: string;
	/** When they answered, in minutes of the plan. */
	readonly at: number;
}

/** Where work is recorded: in the tracking scenario, else in the one on screen (tracking/lines.ts). */
export const recordsIn = (s: ReviewSource): string | null =>
	recordScenario(
		bookingScenario(s.snap, s.index),
		topScenario(s.index),
		s.result.project?.trackingScenario ?? null,
		s.writes,
	);

export function daysOffer(
	s: ReviewSource,
	f: TaskFacts,
	a: Answer,
	who: Who,
	sure: boolean,
): Offer | null {
	if (a.days.length === 0) return null;
	const day = (d: number): string => formatMinutes(s.cal, midnightOf(s.cal, d), 'month-day');
	const all = a.days.map(([x, y]) => (x === y ? day(x) : `${day(x)} – ${day(y)}`)).join(', ');
	const none = { kind: 'days', from: null, to: all, intents: [] } as const;
	if (who.id === null)
		return offer(s, { ...none, refused: refusalMessage('unknown-target') }, sure);
	const person = who.id;
	const top = topScenario(s.index);
	const scenario = recordsIn(s);
	const work = workOf(s.index, s.snap.entry, person, scenario ?? top);
	const base = s.cal.startEpoch;
	const minute = (epoch: number): number => Math.round((epoch - base) / 60);
	const epochs = ([x, y]: Span): Span => [base + x * 60, base + y * 60];
	const hand = work.hand.map(([x, y]): Span => [minute(x), minute(y)]);
	const others = (day: Span): readonly TaskId[] =>
		replaced(work, epochs(day)).filter((t) => t !== f.id);
	const b = bookedDays(
		s,
		a.days,
		hand,
		workingOf(s, person),
		(day) => replaced(work, epochs(day)).length > 0 && others(day).length === 0,
	);
	const why = b.left && trackingStrings.record.problem[b.left](who.name);
	if (b.dates.length === 0) return why ? offer(s, { ...none, refused: why }, sure) : null;
	const steps = b.dates.map((d, i) => {
		const booking: IntentOf<'addBooking'> = {
			type: 'addBooking',
			task: f.id,
			resource: person,
			...d,
			scenario,
		};
		return recordSteps(work, booking, epochs(b.spans[i] ?? [0, 0]), s.cal.env);
	});
	if (steps.includes(null))
		return offer(s, { ...none, refused: refusalMessage('unsupported-form') }, sure);
	const nameOf = (t: TaskId): string => s.index.tasks.get(t)?.name ?? t;
	const stop =
		hasFrozen(s.index, s.snap.entry) &&
		stopOf(
			s.snap,
			s.index,
			{
				task: f.id,
				resource: person,
				scenario: scenario ?? top,
				days: b.spans.map(epochs),
				hours: common(b.spans.map(epochs), workingOf(s, person).map(epochs)),
			},
			(t) => {
				const d = s.result.tasks.find((x) => x.id === t)?.scenarios[scenario ?? top];
				const at = (m: number | null): number | null => (m === null ? null : base + m * 60);
				return d ? { start: at(d.start), end: at(d.end) } : null;
			},
		);
	if (stop) {
		const refused = trackingStrings.record.stops[stop.why](
			nameOf(stop.task),
			stop.others.map(nameOf),
		);
		return offer(s, { ...none, refused }, sure);
	}
	const lose = [...new Set(b.spans.flatMap(others))];
	const note = [
		why && `${all}: ${why}`,
		lose.length > 0 && trackingStrings.record.replaces(lose.map(nameOf)),
	].filter(Boolean);
	return offer(
		s,
		{
			...none,
			to: b.texts.join(', '),
			intents: steps.flatMap((x) => x ?? []),
			spans: b.spans,
			...(note.length > 0 ? { note: note.join(' ') } : {}),
		},
		sure && lose.length === 0,
	);
}
