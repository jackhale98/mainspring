// SPDX-License-Identifier: GPL-2.0-or-later
// The weeks of the phone's Team list (week-load.ts): eight from the status date's week, a group the
// sum of its members, the bands from the thresholds given, and one build per result.
import { describe, expect, it } from 'vitest';
import { at, plan, weekdays } from '../schedule/testing';
import { booking, indexOf, resourceResult, withPeople } from '../workload/testing';
import { DEFAULT_THRESHOLDS } from '../workload/types';
import { STRIP_WEEKS, teamWeeks } from './week-load';

const index = indexOf(`project p "P" 2026-01-05 +12w
resource team "Team" {
  resource a "Ann"
}
task t "T" { effort 4d  allocate a }
`);
const make = (now: string, end = '2026-03-30T00:00:00Z') =>
	withPeople(
		plan([['t', { start: at(7, 9), end: at(14, 17) }]], { now, end, workingTime: weekdays(84) }),
		[resourceResult('team', { group: true }), resourceResult('a', { parent: 'team' })],
		[
			booking(
				'a',
				't',
				// The whole second week, and one day of the third.
				[0, 1, 2, 3, 4, 7].map((d): [number, number] => [at(7 + d, 9), at(7 + d, 17)]),
			),
		],
	);

describe('teamWeeks', () => {
	it('starts at the status date’s week, with hours and bands, a group as its members', () => {
		const w = teamWeeks(make('2026-01-14T00:00:00Z'), index, DEFAULT_THRESHOLDS);
		expect(w?.from).toBe(at(7, 0));
		const a = w?.rows.get('a') ?? [];
		expect(a).toHaveLength(STRIP_WEEKS);
		expect(a[0]).toEqual({ booked: 40 * 60, available: 40 * 60, band: 'full' });
		expect(a[1]).toEqual({ booked: 8 * 60, available: 40 * 60, band: 'spare' });
		expect(a[2]?.booked).toBe(0);
		expect(w?.rows.get('team')).toEqual(a);
	});

	it('takes the plan’s thresholds, and builds once for a result', () => {
		const result = make('2026-01-14T00:00:00Z');
		const first = teamWeeks(result, index, DEFAULT_THRESHOLDS);
		expect(teamWeeks(result, index, DEFAULT_THRESHOLDS)).toBe(first);
		const strict = teamWeeks(result, index, { spareBelow: 10, overAbove: 15 });
		expect(strict?.rows.get('a')?.[1]?.band).toBe('over');
	});

	it('starts at the project start when that is after the status date, and ends with the project', () => {
		const w = teamWeeks(make('2025-01-01T00:00:00Z', '2026-01-19T00:00:00Z'), index, {
			...DEFAULT_THRESHOLDS,
		});
		expect(w?.from).toBe(0);
		expect(w?.rows.get('a')).toHaveLength(2);
	});

	it('is null for a plan that ended before the status date', () => {
		expect(teamWeeks(make('2027-01-01T00:00:00Z'), index, DEFAULT_THRESHOLDS)).toBeNull();
	});

	it('is null for a plan that did not schedule', () => {
		const result = { ...make('2026-01-14T00:00:00Z'), project: null };
		expect(teamWeeks(result, index, DEFAULT_THRESHOLDS)).toBeNull();
	});
});
