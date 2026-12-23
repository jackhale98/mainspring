// SPDX-License-Identifier: GPL-2.0-or-later
// What a person's limits allow per bucket (limit.ts). The oracle is TaskJuggler's own rule, slot by
// slot (Limits.rb): fill a bucket from its first working slot and book while every limit's counter is
// under its value. For one limit that is the answer; several can only leave less, since an early slot
// may use up what a longer limit had for later. On the goldens nobody is booked above it.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { loadCorpus } from '../../../tests/golden/corpus';
import type { LimitResult } from '../../engine/protocol';
import { createTimeZoneHost } from '../../engine/timezone';
import { weekdays } from '../schedule/testing';
import { bucketAxis } from './axis';
import { bucketSums } from './intervals';
import { limitSeries } from './limit';
import type { BucketKind, IntervalSet } from './types';

const DAY = 1440;
const H = 60;
const FRAME = 56 * DAY;
const limit = (kind: string, hours: number, from = 0, to = FRAME): LimitResult => ({
	kind,
	minutes: hours * H,
	interval: [from, to],
	resource: null,
});
const days = (n: number, first = 0): Int32Array =>
	Int32Array.from({ length: Math.ceil((FRAME - first) / (n * DAY)) + 1 }, (_, i) =>
		Math.min(FRAME, first + i * n * DAY),
	);
const working = weekdays(56);
const hours = (s: Int32Array | null): number[] | null => s && Array.from(s, (m) => m / H);

const PERIOD: Record<string, number> = { dailymax: 1, weeklymax: 7, monthlymax: 30, maximum: 56 };

/** TaskJuggler's counters, over the working slots of one bucket. */
function booked(
	limits: readonly LimitResult[],
	set: IntervalSet,
	from: number,
	to: number,
): number {
	const used = new Map<string, number>();
	let n = 0;
	for (const [a, b] of set) {
		for (let m = Math.max(a, from); m < Math.min(b, to); m += H) {
			const keys = limits.flatMap((l, i) => {
				if (m < l.interval[0] || m >= l.interval[1]) return [];
				const p = l.kind === 'maximum' ? 0 : (m - l.interval[0]) / ((PERIOD[l.kind] ?? 0) * DAY);
				return [{ key: `${i} ${Math.floor(p)}`, max: l.minutes }];
			});
			if (keys.some(({ key, max }) => (used.get(key) ?? 0) >= max)) continue;
			for (const { key } of keys) used.set(key, (used.get(key) ?? 0) + H);
			n += H;
		}
	}
	return n;
}

describe('limitSeries', () => {
	it('is null without a limit that holds work back', () => {
		expect(limitSeries([], working, days(7))).toBeNull();
		expect(limitSeries([limit('weeklymin', 20)], working, days(7))).toBeNull();
	});

	it('is the limit, or the working time when that is less', () => {
		expect(hours(limitSeries([limit('weeklymax', 20)], working, days(7)))).toEqual(
			Array(8).fill(20),
		);
		// A day: the week's 20 hours do not hold back its 8.
		expect(hours(limitSeries([limit('weeklymax', 20)], working, days(1)))?.slice(0, 7)).toEqual([
			8, 8, 8, 8, 8, 0, 0,
		]);
		const short: IntervalSet = working.slice(0, 2);
		expect(hours(limitSeries([limit('weeklymax', 20)], short, days(7)))?.slice(0, 2)).toEqual([
			16, 0,
		]);
	});

	it('takes the daily limit into the week, and the least of several', () => {
		expect(hours(limitSeries([limit('dailymax', 4)], working, days(7)))?.[0]).toBe(20);
		const both = [limit('dailymax', 4), limit('weeklymax', 14)];
		expect(hours(limitSeries(both, working, days(7)))?.[0]).toBe(14);
		expect(hours(limitSeries(both, working, days(28)))?.[0]).toBe(56);
	});

	it('counts a month as 30 days from the start of its interval', () => {
		// 31 days: the first 30 have one limit, and the last day (a Wednesday) is in the next period.
		const bounds = Int32Array.from([0, 31 * DAY, FRAME]);
		expect(hours(limitSeries([limit('monthlymax', 48)], working, bounds))?.[0]).toBe(56);
	});

	it('holds nothing back outside its interval', () => {
		// A frame's last, incomplete week is not in a weekly limit's interval: here from its Thursday on.
		const some = [limit('weeklymax', 20, -2 * DAY, 45 * DAY)];
		expect(hours(limitSeries(some, working, days(7)))?.slice(-2)).toEqual([36, 40]);
	});

	it('is what TaskJuggler’s counters let through', () => {
		const kind = fc.constantFrom('dailymax', 'weeklymax', 'monthlymax', 'maximum');
		const one = fc
			.record({
				kind,
				hours: fc.integer({ min: 1, max: 60 }),
				from: fc.integer({ min: -6, max: 20 }),
				length: fc.integer({ min: 1, max: 60 }),
			})
			.map((l) => limit(l.kind, l.hours, l.from * DAY, (l.from + l.length) * DAY));
		fc.assert(
			fc.property(
				fc.array(one, { minLength: 1, maxLength: 3 }),
				fc.constantFrom(1, 5, 7, 30),
				(limits, n) => {
					const bounds = days(n);
					const got = limitSeries(limits, working, bounds) as Int32Array;
					const open = bucketSums(working, bounds);
					got.forEach((most, b) => {
						const oracle = booked(limits, working, bounds[b] as number, bounds[b + 1] as number);
						if (limits.length === 1) expect(most).toBe(oracle);
						expect(most).toBeGreaterThanOrEqual(oracle);
						expect(most).toBeLessThanOrEqual(open[b] as number);
					});
				},
			),
			{ numRuns: 300 },
		);
	});
});

describe('on the golden plans', () => {
	const zones = createTimeZoneHost();
	const kinds: BucketKind[] = ['day', 'week', 'month'];
	it('nobody is booked above what their limits allow, and some are at it', () => {
		let reached = 0;
		for (const { golden } of loadCorpus()) {
			const { result } = golden;
			const project = result.project;
			if (!project) continue;
			for (const r of result.resources) {
				for (const [scenario, rs] of Object.entries(r.scenarios)) {
					if (r.group || rs.limits.length === 0) continue;
					const set = rs.workingTime ?? project.workingTime;
					const theirs = result.bookings
						.filter((b) => b.resource === r.id && b.scenario === scenario)
						.flatMap((b) => b.intervals)
						.sort((a, b) => a[0] - b[0]);
					for (const kind of kinds) {
						const { bounds } = bucketAxis(project, zones, kind);
						const most = limitSeries(rs.limits, set, bounds);
						const sums = bucketSums(theirs, bounds);
						const open = bucketSums(set, bounds);
						most?.forEach((n, i) => {
							expect(sums[i], `${r.id} ${kind} ${i}`).toBeLessThanOrEqual(n);
							if (n < (open[i] as number) && sums[i] === n) reached++;
						});
					}
				}
			}
		}
		expect(reached).toBeGreaterThan(20);
	});
});
