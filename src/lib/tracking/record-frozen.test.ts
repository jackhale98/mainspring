// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { trackingStrings } from '../strings-tracking';
import { applyIntent } from '../tjp/edit/apply';
import { setup, textsAfter } from '../tjp/edit/testing';
import { byHand, daysOf, frozenRecord, overFrozen, type Ask } from './record-frozen';

const cal = { startEpoch: Date.parse('2026-01-05T00:00:00Z') / 1000, env: { zone: 'UTC' } };
const files = {
	'plan.tjp': `project p "Plan" 2026-01-05 +2m {
  timezone "UTC"
  now 2026-01-08
  trackingscenario plan
}
resource ann "Ann"
task a "Design" { effort 3d allocate ann }
task b "Build" { effort 2d allocate ann }
task c "Check" { depends !b effort 1d allocate ann }
include "plan-bookings.tji"
`,
	'plan-bookings.tji': `supplement resource ann {
  booking a 2026-01-05-09:00-+0000 + 8.0h { overtime 2 }
  booking b 2026-01-06-09:00-+0000 + 8.0h { overtime 2 }
  booking c 2026-01-07-09:00-+0000 + 8.0h { overtime 2 }
}
`,
};
/** The schedule on screen, as far as it is asked: nine to five on every day, and no dates. */
const result = {
	project: { workingTime: [] },
	resources: [
		{
			id: 'ann',
			scenarios: {
				plan: { workingTime: [0, 1, 2, 3, 4].map((d) => [d * 1440 + 540, d * 1440 + 1020]) },
			},
		},
	],
	tasks: [],
} as unknown as ScheduleResult;
const days = (from: string, to = from) => daysOf({ from, to }, cal)!;
/** The days are the form's; the booking is all of them unless `start` and `end` say hours. */
const ask = (task: string, day: string, start = day, end = `${day}-24:00`): Ask => ({
	booking: {
		type: 'addBooking',
		task,
		resource: 'ann',
		start,
		end: end.endsWith('24:00') ? next(day) : end,
		scenario: null,
	},
	days: days(day),
	result,
	cal,
});
const next = (day: string): string =>
	new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

describe('recording on a frozen day', () => {
	const s = setup(files);

	it('takes the form’s days whole, and none while they say none', () => {
		expect(days('2026-01-05', '2026-01-06')).toEqual([cal.startEpoch, cal.startEpoch + 2 * 86_400]);
		expect(daysOf({ from: '2026-01-06', to: '2026-01-05' }, cal)).toBeNull();
		expect(daysOf({ from: '', to: '2026-01-05' }, cal)).toBeNull();
	});

	it('leaves what a freeze wrote out of what is recorded already', () => {
		expect(s.index.bookings).toHaveLength(3);
		expect(byHand(s.index.bookings, 'plan.tjp')).toEqual([]);
	});

	it('names the tasks that lose work: the task itself only when it gets fewer hours', () => {
		const over = (a: Ask) => overFrozen(s.snap, s.index, a);
		expect(over(ask('a', '2026-01-05'))).toEqual({ replaces: null, refused: null });
		expect(over(ask('a', '2026-01-07'))).toEqual({
			replaces: trackingStrings.record.replaces(['Check']),
			refused: null,
		});
		expect(over(ask('a', '2026-01-05', '2026-01-05-09:00', '2026-01-05-12:00'))).toEqual({
			replaces: trackingStrings.record.replaces(['Design']),
			refused: null,
		});
	});

	it('refuses where work after a task that would lose some has begun', () => {
		const refused = trackingStrings.record.stops.leaves('Build', ['Check']);
		expect(overFrozen(s.snap, s.index, ask('a', '2026-01-06'))).toEqual({
			replaces: null,
			refused,
		});
		expect(frozenRecord(s.snap, s.index, ask('a', '2026-01-06'))).toEqual({ refused });
	});

	it('clears the person’s frozen work of the day and records in one edit', () => {
		const some = ask('a', '2026-01-05', '2026-01-05-09:00', '2026-01-05-12:00');
		const r = frozenRecord(s.snap, s.index, some);
		if (!('intent' in r)) throw new Error(r.refused);
		expect(r.intent.type).toBe('batch');
		const after = textsAfter(s.snap, applyIntent(s.snap, s.index, r.intent));
		expect(after['plan-bookings.tji']).not.toContain('booking a ');
		expect(after['plan.tjp']).toContain('booking ann 2026-01-05-09:00 - 2026-01-05-12:00');
	});

	it('is the booking alone on a day without frozen work', () => {
		const some = ask('a', '2026-01-08');
		expect(frozenRecord(s.snap, s.index, some)).toEqual({ intent: some.booking });
	});
});
