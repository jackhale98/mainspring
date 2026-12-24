// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { trackingStrings } from '../strings-tracking';
import { applyIntent } from '../tjp/edit/apply';
import { setup, textsAfter } from '../tjp/edit/testing';
import { byHand, daysOf, frozenRecord, overFrozen } from './record-frozen';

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
const days = (from: string, to = from) => daysOf({ from, to }, cal)!;
const book = (task: string, start: string, end: string) =>
	({ type: 'addBooking', task, resource: 'ann', start, end, scenario: null }) as const;

describe('recording on a frozen day', () => {
	const s = setup(files);
	const ask = (task: string) => ({ task, resource: 'ann', scenario: null });

	it('takes the form’s days whole, and none while they say none', () => {
		expect(days('2026-01-05', '2026-01-06')).toEqual([cal.startEpoch, cal.startEpoch + 2 * 86_400]);
		expect(daysOf({ from: '2026-01-06', to: '2026-01-05' }, cal)).toBeNull();
		expect(daysOf({ from: '', to: '2026-01-05' }, cal)).toBeNull();
	});

	it('leaves what a freeze wrote out of what is recorded already', () => {
		expect(s.index.bookings).toHaveLength(3);
		expect(byHand(s.index.bookings, 'plan.tjp')).toEqual([]);
	});

	it('names the other tasks that lose work, and not the task itself', () => {
		const none = { replaces: null, refused: null };
		expect(overFrozen(s.snap, s.index, ask('a'), days('2026-01-05'))).toEqual(none);
		expect(overFrozen(s.snap, s.index, ask('a'), days('2026-01-07'))).toEqual({
			replaces: trackingStrings.record.replaces(['Check']),
			refused: null,
		});
	});

	it('refuses where work after a task that would lose some has begun', () => {
		const refused = trackingStrings.record.leaves('Build', ['Check']);
		expect(overFrozen(s.snap, s.index, ask('a'), days('2026-01-06'))).toEqual({
			replaces: null,
			refused,
		});
		const r = frozenRecord(
			s.snap,
			s.index,
			book('a', '2026-01-06', '2026-01-07'),
			days('2026-01-06'),
			cal.env,
		);
		expect(r).toEqual({ refused });
	});

	it('clears the person’s frozen work of the day and records in one edit', () => {
		const booking = book('a', '2026-01-05-09:00', '2026-01-05-12:00');
		const r = frozenRecord(s.snap, s.index, booking, days('2026-01-05'), cal.env);
		if (!('intent' in r)) throw new Error(r.refused);
		expect(r.intent.type).toBe('batch');
		const after = textsAfter(s.snap, applyIntent(s.snap, s.index, r.intent));
		expect(after['plan-bookings.tji']).not.toContain('booking a ');
		expect(after['plan.tjp']).toContain('booking ann 2026-01-05-09:00 - 2026-01-05-12:00');
	});

	it('is the booking alone on a day without frozen work', () => {
		const booking = book('a', '2026-01-08', '2026-01-09');
		expect(frozenRecord(s.snap, s.index, booking, days('2026-01-08'), cal.env)).toEqual({
			intent: booking,
		});
	});
});
