// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a person's `limits` let them work in each bucket of an axis (phase-5.md, release 6: limits in
 * the Workload), from v4 `ResourceScenarioResult.limits`: the engine's own list, inheritance done,
 * each with the interval it holds in.
 *
 * TaskJuggler counts booked slots per period from the start of the interval: 24 hours, 7 days, or 30
 * days for a "month" (Limits.rb:180-236), and a person must be under every limit. So the time open in
 * a bucket is the least any one limit allows there: the sum, over its periods, of the limit or of the
 * working time in the period, whichever is less, with the daily limits applied to that time first.
 * Outside its interval a limit holds nothing back: a weekly one does not cover the frame's last,
 * incomplete week. A month of 31 days has parts of two 30-day periods, so it can hold a day more than
 * the monthly limit, as TaskJuggler's own schedule can.
 */
import type { LimitResult, Minutes } from '../../engine/protocol';
import { bucketSums } from './intervals';
import type { IntervalSet } from './types';

const DAY = 1440;
/** Only these hold work back; `maximum` has one period, its interval. */
const PERIOD: Readonly<Record<string, number>> = {
	dailymax: DAY,
	weeklymax: 7 * DAY,
	monthlymax: 30 * DAY,
	maximum: Infinity,
};

const periodOf = (l: LimitResult): number =>
	Math.min(PERIOD[l.kind] ?? 0, l.interval[1] - l.interval[0]);

/**
 * The most minutes the limits allow in each bucket [bounds[i], bounds[i + 1]), never more than
 * the working time there. Null when no limit holds the person back at all.
 */
export function limitSeries(
	limits: readonly LimitResult[],
	working: IntervalSet,
	bounds: Int32Array,
): Int32Array | null {
	const upper = limits.filter((l) => periodOf(l) > 0);
	const count = bounds.length - 1;
	if (upper.length === 0 || count <= 0) return null;
	const first = bounds[0] as number;
	const last = bounds[count] as number;
	// Cut at every bucket, and at every period of every limit, so each piece lies in one of each.
	const cuts = new Set<Minutes>(bounds);
	for (const l of upper) {
		const [from, to] = l.interval;
		const step = periodOf(l);
		for (let m = from; m < to && m < last; m += step) if (m > first) cuts.add(m);
		if (to > first && to < last) cuts.add(to);
	}
	const at = Int32Array.from(cuts).sort();
	const open = bucketSums(working, at);
	const inside = (l: LimitResult, m: Minutes): boolean => m >= l.interval[0] && m < l.interval[1];
	const daily = upper.filter((l) => l.kind === 'dailymax');
	const longer = upper.filter((l) => l.kind !== 'dailymax');

	/** The minutes per bucket when each period of `l` holds at most its minutes. */
	const held = (l: LimitResult, minutes: Int32Array, into: (piece: number, n: number) => void) => {
		let period = -1;
		let bucket = -1;
		let left = 0;
		for (let i = 0, b = 0; i < minutes.length; i++) {
			const m = at[i] as number;
			while ((bounds[b + 1] as number) <= m) b++;
			let n = minutes[i] as number;
			if (inside(l, m)) {
				const p = Math.floor((m - l.interval[0]) / periodOf(l));
				if (p !== period || b !== bucket) left = l.minutes;
				period = p;
				bucket = b;
				n = Math.min(n, left);
				left -= n;
			}
			into(i, n);
		}
	};
	for (const l of daily) held(l, open, (i, n) => (open[i] = n));

	const bucketOf = (into: Int32Array): ((piece: number, n: number) => void) => {
		let b = 0;
		return (i, n) => {
			while ((bounds[b + 1] as number) <= (at[i] as number)) b++;
			into[b] = (into[b] as number) + n;
		};
	};
	const out = new Int32Array(count);
	const sum = bucketOf(out);
	open.forEach((n, i) => sum(i, n));
	for (const l of longer) {
		const most = new Int32Array(count);
		held(l, open, bucketOf(most));
		for (let b = 0; b < count; b++) out[b] = Math.min(out[b] as number, most[b] as number);
	}
	return out;
}
