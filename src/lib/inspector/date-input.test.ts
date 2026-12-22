// SPDX-License-Identifier: GPL-2.0-or-later
// The date and time fields' values against TaskJuggler's written dates (date-input.ts).
import { describe, expect, it } from 'vitest';
import { dateParts, writtenDate } from './date-input';

describe('dateParts', () => {
	it('reads a date, with or without a time, and an empty field', () => {
		expect(dateParts('2026-03-02')).toEqual({ date: '2026-03-02', time: '' });
		expect(dateParts(' 2026-03-02-09:30 ')).toEqual({ date: '2026-03-02', time: '09:30' });
		expect(dateParts('2026-3-2-9:30')).toEqual({ date: '2026-03-02', time: '09:30' });
		expect(dateParts('')).toEqual({ date: '', time: '' });
	});

	it('leaves to the text what the fields cannot say', () => {
		for (const t of [
			'2026-03-02-09:30:15',
			'2026-03-02-09:30-+0100',
			'2026-02-30',
			'2026-13-01',
			'2026-03-02-24:00',
			'%{2026-03-02 +1w}',
		])
			expect(dateParts(t), t).toBeNull();
	});
});

describe('writtenDate', () => {
	it('writes back what was read', () => {
		for (const t of ['2026-03-02', '2026-03-02-09:30', ''])
			expect(writtenDate(dateParts(t)!)).toBe(t);
	});

	it('is empty without a date, and drops the seconds a browser may add', () => {
		expect(writtenDate({ date: '', time: '09:00' })).toBe('');
		expect(writtenDate({ date: '2026-03-02', time: '09:00:00' })).toBe('2026-03-02-09:00');
	});
});
