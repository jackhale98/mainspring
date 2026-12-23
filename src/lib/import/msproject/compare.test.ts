// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../../engine/protocol';
import { dateChanges } from './compare';

const HOUR = 60;
const DAY = 24 * HOUR;
/** Monday 2026-03-02 and the week after it, 8:00 to 17:00 without the hour from 12:00. */
const workingTime = [0, 1, 2, 3, 4, 7, 8].flatMap((d) => [
	[d * DAY + 8 * HOUR, d * DAY + 12 * HOUR] as const,
	[d * DAY + 13 * HOUR, d * DAY + 17 * HOUR] as const,
]);
const result = (tasks: Record<string, readonly [number | null, number | null]>): ScheduleResult =>
	({
		project: {
			start: '2026-03-02T00:00:00Z',
			workingTime,
			scenarios: [{ id: 'plan', name: 'Plan', active: true, parent: null }],
		},
		tasks: Object.entries(tasks).map(([id, [start, end]]) => ({
			id,
			name: id,
			scenarios: { plan: { start, end } },
		})),
	}) as unknown as ScheduleResult;
const file = (start: string, end: string) => [{ task: 'a', name: 'A', start, end }];
const changed = (now: readonly [number | null, number | null], start: string, end: string) =>
	dateChanges(result({ a: now }), file(start, end));

describe('dateChanges', () => {
	it('takes times without working time between them as one', () => {
		expect(changed([0, 17 * HOUR], '2026-03-02T08:00Z', '2026-03-02T17:00Z')).toEqual([]);
		// Friday evening and Monday morning.
		expect(
			changed([4 * DAY + 17 * HOUR, 7 * DAY + 17 * HOUR], '2026-03-09T08:00Z', '2026-03-10T08:00Z'),
		).toEqual([]);
		expect(changed([12 * HOUR, 13 * HOUR], '2026-03-02T13:00Z', '2026-03-02T12:00Z')).toEqual([]);
	});

	it('lists what moved by any working time, with both', () => {
		const [c] = changed([8 * HOUR + 30, 17 * HOUR], '2026-03-02T08:00Z', '2026-03-02T17:00Z');
		const zero = Date.UTC(2026, 2, 2) / 60_000;
		expect(c).toEqual({
			task: 'a',
			name: 'A',
			was: { start: zero + 8 * HOUR, end: zero + 17 * HOUR },
			now: { start: zero + 8 * HOUR + 30, end: zero + 17 * HOUR },
		});
	});

	it('lists a task without dates, and nothing when there is no schedule', () => {
		expect(changed([null, null], '2026-03-02T08:00Z', '2026-03-02T17:00Z')).toMatchObject([
			{ task: 'a', now: null },
		]);
		expect(dateChanges({ project: null } as ScheduleResult, [])).toEqual([]);
	});
});
