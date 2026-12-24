// SPDX-License-Identifier: GPL-2.0-or-later
// What a record would do to the tasks around it, in a frozen plan. That the engine agrees: frozen-stop.engine.test.ts.
import { describe, expect, it } from 'vitest';
import { setup } from '../tjp/edit/testing';
import { stopOf, type Shown, type Stretch } from './frozen-stop';

const DAY = 86_400;
const START = Date.parse('2026-01-05T00:00:00Z') / 1000;
/** The day of January, nine to five or from and to these hours. */
const hours = (day: number, from = 9, to = 17): Stretch => [
	START + (day - 5) * DAY + from * 3600,
	START + (day - 5) * DAY + to * 3600,
];
const whole = (day: number): Stretch => [START + (day - 5) * DAY, START + (day - 4) * DAY];

/** Walls (5th to 7th), then Paint (8th, 9th), which begins by its record; `more` in the tasks. */
function plan(walls = 'effort 3d', paint = 'effort 2d', dates = '') {
	return setup({
		'plan.tjp': `project p "Plan" 2026-01-05 +2m {
  timezone "UTC"
  now 2026-01-12
}
resource ana "Ana"
resource ben "Ben"
task early "Early" { effort 1d allocate ben }
task walls "Walls" { depends !early { onstart } ${walls} allocate ana }
task paint "Paint" { depends !walls ${paint} allocate ben }
include "plan-bookings.tji"
`,
		'plan-bookings.tji': `supplement resource ana {
  booking walls 2026-01-05-09:00-+0000 + 8.0h,
          2026-01-06-09:00-+0000 + 8.0h,
          2026-01-07-09:00-+0000 + 8.0h { overtime 2 }
}
supplement resource ben {
  booking paint 2026-01-08-09:00-+0000 + 8.0h,
          2026-01-09-09:00-+0000 + 8.0h { overtime 2 }
}
${dates}`,
	});
}
const none: Shown = () => null;
const record = (
	s: ReturnType<typeof plan>,
	task: string,
	resource: string,
	days: number[],
	at: Stretch[],
	shown = none,
) =>
	stopOf(
		s.snap,
		s.index,
		{ task, resource, scenario: 'plan', days: days.map(whole), hours: at },
		shown,
	);

describe('stopOf', () => {
	it('lets a record be that says what is frozen, or more of it', () => {
		expect(record(plan(), 'walls', 'ana', [6], [hours(6)])).toBeNull();
		expect(record(plan(), 'walls', 'ben', [7], [hours(7)])).toBeNull();
		expect(record(plan(), 'paint', 'ben', [9], [])).toBeNull();
	});

	it('says that the task would end after the next one began', () => {
		const ends = { why: 'ends', task: 'walls', others: ['paint'] };
		expect(record(plan(), 'walls', 'ana', [8], [hours(8)])).toEqual(ends);
		expect(record(plan('length 3d'), 'walls', 'ana', [8], [hours(8)])).toEqual(ends);
	});

	it('goes by a date the freeze wrote for a task without recorded work', () => {
		const s = plan('effort 3d', 'duration 2d', 'supplement task paint { start 2026-01-07 }\n');
		expect(record(s, 'walls', 'ana', [8], [hours(8)])).toBeNull();
		const later = plan(
			'effort 3d',
			'duration 2d',
			'supplement task paint { start 2026-01-07-17:00 }\n',
		);
		expect(record(later, 'walls', 'ana', [8], [hours(8)])?.why).toBe('ends');
	});

	it('says that work would be left over, for a task sized by effort', () => {
		const leaves = { why: 'leaves', task: 'walls', others: ['paint'] };
		// Three hours instead of the frozen day; and another task's work on a day of the walls.
		expect(record(plan(), 'walls', 'ana', [6], [hours(6, 9, 12)])).toEqual(leaves);
		expect(record(plan(), 'early', 'ana', [6], [hours(6)])).toEqual(leaves);
		expect(record(plan('length 3d'), 'walls', 'ana', [6], [hours(6, 9, 12)])).toBeNull();
	});

	it('says that the task would begin before the one it waits for is over', () => {
		const shown: Shown = (t) => (t === 'walls' ? { start: hours(5)[0], end: hours(7)[1] } : null);
		expect(record(plan(), 'paint', 'ben', [6], [hours(6)], shown)).toEqual({
			why: 'early',
			task: 'paint',
			others: ['walls'],
		});
	});

	it('says that the task would begin before the one it starts with', () => {
		const shown: Shown = (t) => (t === 'early' ? { start: hours(5, 12)[0], end: null } : null);
		const s = plan();
		// The day is cleared first, so the walls begin at nine, and "early" only at noon.
		expect(record(s, 'walls', 'ana', [5], [hours(5, 8)], shown)).toEqual({
			why: 'before',
			task: 'walls',
			others: ['early'],
		});
	});
});
