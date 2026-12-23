// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../../engine/protocol';
import { dateChanges } from './compare';
import type { ImportedDates } from './types';

const HOUR = 60;
const DAY = 24 * HOUR;
/** Monday 2026-03-02 and the week after it, 8:00 to 17:00 without the hour from 12:00. */
const workingTime = [0, 1, 2, 3, 4, 7, 8].flatMap((d) => [
	[d * DAY + 8 * HOUR, d * DAY + 12 * HOUR] as const,
	[d * DAY + 13 * HOUR, d * DAY + 17 * HOUR] as const,
]);
const DAYS_OFF = [5, 6].map((d) => [d * DAY + 8 * HOUR, d * DAY + 16 * HOUR] as const);
const result = (
	tasks: Record<string, readonly [number | null, number | null]>,
	allocated: readonly string[] = [],
	parent: Record<string, string> = {},
): ScheduleResult =>
	({
		project: {
			start: '2026-03-02T00:00:00Z',
			workingTime,
			scenarios: [{ id: 'plan', name: 'Plan', active: true, parent: null }],
		},
		resources: [
			{ id: 'office', scenarios: { plan: { workingTime: null } } },
			{ id: 'weekend', scenarios: { plan: { workingTime: DAYS_OFF } } },
		],
		tasks: Object.entries(tasks).map(([id, [start, end]]) => ({
			id,
			name: id,
			parent: parent[id] ?? null,
			scenarios: { plan: { start, end, allocated } },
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
			differs: { start: true, end: false },
		});
	});

	it('says which of the two differs, by working time and not by the number', () => {
		// Friday 17:00 is Monday 8:00; the finish is a day later.
		const now = [4 * DAY + 17 * HOUR, 8 * DAY + 17 * HOUR] as const;
		expect(changed(now, '2026-03-09T08:00Z', '2026-03-09T17:00Z')).toMatchObject([
			{ differs: { start: false, end: true } },
		]);
	});

	it('goes by who is on the task, and by the clock for elapsed time', () => {
		// Friday 17:00 to Sunday 16:00 in the plan, Saturday 16:00 in Project.
		const now = { a: [4 * DAY + 17 * HOUR, 6 * DAY + 16 * HOUR] } as const;
		const moved = (allocated: readonly string[], by?: 'people' | 'clock'): number =>
			dateChanges(result(now, allocated), [
				{
					...file('2026-03-06T17:00Z', '2026-03-07T16:00Z')[0],
					...(by ? { by } : {}),
				} as ImportedDates,
			]).length;
		expect(moved(['office'], 'people')).toBe(0);
		expect(moved(['weekend'], 'people')).toBe(1);
		expect(moved(['office', 'weekend'], 'people')).toBe(1);
		expect(moved([])).toBe(0);
		expect(moved([], 'people')).toBe(0);
		expect(moved(['weekend'])).toBe(1);
		expect(moved([], 'clock')).toBe(1);
	});

	it('takes a group as the task at its edge is', () => {
		const now = { g: [8 * HOUR, 6 * DAY + 16 * HOUR], b: [8 * HOUR, 6 * DAY + 16 * HOUR] } as const;
		const was = file('2026-03-02T08:00Z', '2026-03-07T16:00Z')[0];
		const list = [
			{ ...was, task: 'g', name: 'G' },
			{ ...was, task: 'b', name: 'B', by: 'people' },
		] as readonly ImportedDates[];
		const moved = (who: string) =>
			dateChanges(result(now, [who], { b: 'g' }), list).map((c) => c.task);
		expect(moved('weekend')).toEqual(['g', 'b']);
		expect(moved('office')).toEqual([]);
	});

	it('lists a task without dates, and nothing when there is no schedule', () => {
		expect(changed([null, null], '2026-03-02T08:00Z', '2026-03-02T17:00Z')).toMatchObject([
			{ task: 'a', now: null, differs: { start: true, end: true } },
		]);
		expect(dateChanges({ project: null } as ScheduleResult, [])).toEqual([]);
	});
});
