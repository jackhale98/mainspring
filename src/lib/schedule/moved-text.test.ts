// SPDX-License-Identifier: GPL-2.0-or-later
// The words of the list of moved tasks (moved-text.ts).
import { describe, expect, it } from 'vitest';
import { dates, movedBy, shift } from './moved-text';
import { project } from './testing';

const D = 1440;
const p = project({ start: '2026-01-05T00:00:00Z', timezone: null });
const cal = { startEpoch: Date.UTC(2026, 0, 5) / 1000, env: { zone: null }, locale: 'en-US' };

describe('how far something moved', () => {
	it('is in days from a day on, else in hours', () => {
		expect([D, -D, 3 * D, 90, -60, 20, 0].map((m) => shift(10 * D, 10 * D + m))).toEqual([
			'+1 day',
			'−1 day',
			'+3 days',
			'+2 hours',
			'−1 hour',
			'+<1 hour',
			null,
		]);
	});

	it('is about the end, about the start when the end stays, and says when one has no dates', () => {
		const of = (a: [number | null, number | null], b: [number | null, number | null]) =>
			movedBy(
				{ task: 't', a: { start: a[0], end: a[1] }, b: { start: b[0], end: b[1] } },
				'Plan',
				'Actual',
			);
		expect(of([0, D], [D, 3 * D])).toBe('+2 days');
		expect(of([0, 5 * D], [D, 5 * D])).toBe('Start +1 day');
		expect(of([null, null], [0, D])).toBe('Actual only');
		expect(of([0, D], [null, null])).toBe('Plan only');
	});
});

describe('both dates', () => {
	it('are days, an end the last day worked', () => {
		expect(dates(p, cal, 0, D, false)).toEqual(['Jan 5', 'Jan 6']);
		expect(dates(p, cal, D, 2 * D, true)).toEqual(['Jan 5', 'Jan 6']);
		expect(dates(p, cal, null, 0, false)).toEqual(['No date', 'Jan 5, 2026']);
		expect(dates(p, cal, 0, 365 * D, false)).toEqual(['Jan 5, 2026', 'Jan 5, 2027']);
	});
	it('say the time when they are on one day', () => {
		const [a, b] = dates(p, cal, 600, 960, true);
		expect([a, b].map((x) => x.replace(/\s/g, ' '))).toEqual(['Jan 5, 10:00 AM', 'Jan 5, 4:00 PM']);
	});
});
