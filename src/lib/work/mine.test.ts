// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { workingTimeFromPairs } from '../schedule/working-time';
import { mine } from './mine';
import { item } from './testing';

const DAY = 1440;
// 1970-01-05 is a Monday: four weeks of Monday to Friday, 9 to 17.
const wt = workingTimeFromPairs(
	Array.from({ length: 28 }, (_, d) => d)
		.filter((d) => d % 7 < 5)
		.map((d) => [d * DAY + 540, d * DAY + 1020] as const),
	{ resolution: 60, frameEnd: 28 * DAY, startEpoch: 4 * DAY * 60, env: { zone: 'UTC' } },
);
const now = 2 * DAY + 600; // Wednesday, 10:00
const at = (day: number): number => day * DAY + 540;
const me = { people: ['me'] };

describe('My work (phase-5.md 5.1)', () => {
	it('puts each booked task in the first group that fits', () => {
		const items = [
			item({ ...me, task: 'done', recorded: 100, end: 0 }),
			item({ ...me, task: 'late', late: 'should-have-started', start: 0, end: at(9) }),
			item({ ...me, task: 'late-doing', recorded: 50, late: 'overdue', start: 0, end: at(1) }),
			item({ ...me, task: 'doing-early', recorded: 5, start: at(20), end: at(21) }),
			item({ ...me, task: 'starts-now', start: now, end: at(4) }),
			item({ ...me, task: 'tenth-day', start: at(16), end: at(17) }),
			item({ ...me, task: 'eleventh-day', start: at(17), end: at(18) }),
			item({ ...me, task: 'no-dates' }),
			item({ people: ['you'], task: 'not-mine', start: now, end: at(4) }),
		];
		const got = Object.fromEntries(
			[...mine(items, 'me', now, wt)].map(([g, l]) => [g, l.map((i) => i.task)]),
		);
		expect(got).toEqual({
			late: ['late-doing', 'late'],
			now: ['starts-now', 'doing-early'],
			next: ['tenth-day'],
			later: ['eleventh-day', 'no-dates'],
			done: ['done'],
		});
	});

	it('is empty for someone who is booked on nothing', () => {
		const groups = mine([item({ people: ['you'] })], 'me', now, wt);
		expect([...groups.values()].flat()).toEqual([]);
	});
});
