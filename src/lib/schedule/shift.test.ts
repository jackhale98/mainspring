// SPDX-License-Identifier: GPL-2.0-or-later
import { expect, it } from 'vitest';
import { shift } from './shift';

const D = 1440;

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
