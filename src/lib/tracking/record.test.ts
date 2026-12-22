// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ProjectInfo } from '../../engine/protocol';
import { createTimeZoneHost } from '../../engine/timezone';
import type { GanttCalendar } from '../gantt/ticks';
import { proposed, recordable, recordedDates, recordText, type RecordForm } from './record';

const D = 1440;
const zones = createTimeZoneHost();
function plan(now: string, start = '2026-03-02T00:00:00Z', zone: string | null = null) {
	const project = {
		start,
		end: '2026-06-01T00:00:00Z',
		now,
		timezone: zone,
		timingResolutionMin: 60,
	} as ProjectInfo;
	const cal: GanttCalendar = { startEpoch: Date.parse(start) / 1000, env: { zone, zones } };
	return { project, cal };
}
const form = (from: string, to: string, fromTime = '', toTime = ''): RecordForm => ({
	from,
	to,
	fromTime,
	toTime,
});

describe('recordable', () => {
	it('ends on the day before a status date at midnight, and on its own day otherwise', () => {
		const a = plan('2026-03-16T00:00:00Z');
		expect(recordable(a.project, a.cal)).toEqual({ first: '2026-03-02', last: '2026-03-15' });
		const b = plan('2026-03-16T15:00:00Z');
		expect(recordable(b.project, b.cal)?.last).toBe('2026-03-16');
	});
	it('is nothing at or before the plan’s start', () => {
		for (const now of ['2026-03-02T00:00:00Z', '2026-03-02T00:30:00Z', '2026-01-01T00:00:00Z']) {
			const a = plan(now);
			expect(recordable(a.project, a.cal)).toBeNull();
		}
	});
	it('ends with the plan', () => {
		const a = plan('2026-08-01T00:00:00Z');
		expect(recordable(a.project, a.cal)?.last).toBe('2026-05-31');
	});
});

describe('proposed', () => {
	const { project, cal } = plan('2026-03-16T00:00:00Z');
	const r = recordable(project, cal)!;
	it('is the task’s days up to the status date', () => {
		expect(proposed(r, cal, { start: 2 * D + 540, end: 30 * D }, [])).toEqual(
			form('2026-03-04', '2026-03-15'),
		);
		expect(proposed(r, cal, { start: 2 * D + 540, end: 4 * D }, [])).toEqual(
			form('2026-03-04', '2026-03-05'),
		);
	});
	it('goes on where the records end', () => {
		expect(proposed(r, cal, { start: 2 * D, end: 4 * D }, [[2 * D, 5 * D]])).toEqual(
			form('2026-03-07', '2026-03-15'),
		);
	});
	it('stays within the days there are', () => {
		expect(proposed(r, cal, { start: 40 * D, end: 50 * D }, [])).toEqual(
			form('2026-03-15', '2026-03-15'),
		);
		expect(proposed(r, cal, { start: null, end: null }, [])).toEqual(
			form('2026-03-15', '2026-03-15'),
		);
		expect(proposed(r, cal, { start: D, end: 2 * D }, [[0, 14 * D]])).toEqual(
			form('2026-03-15', '2026-03-15'),
		);
	});
});

describe('recordedDates', () => {
	const { project, cal } = plan('2026-03-16T15:00:00Z');
	const at = (f: RecordForm, recorded: Array<[number, number]> = []) =>
		recordedDates(f, project, cal, recorded, working);
	// 7 and 8 March are the weekend.
	const working: Array<[number, number]> = [
		[0, 5 * D],
		[7 * D, 90 * D],
	];
	it('writes whole days, the last one included', () => {
		expect(at(form('2026-03-10', '2026-03-11'))).toEqual({
			start: '2026-03-10',
			end: '2026-03-12',
		});
	});
	it('ends at the status date on its own day', () => {
		expect(at(form('2026-03-16', '2026-03-16'))).toEqual({
			start: '2026-03-16',
			end: '2026-03-16-15:00',
		});
	});
	it('takes times', () => {
		expect(at(form('2026-03-10', '2026-03-10', '09:00', '12:00'))).toEqual({
			start: '2026-03-10-09:00',
			end: '2026-03-10-12:00',
		});
	});
	it('takes up where the morning’s record ends', () => {
		expect(at(form('2026-03-10', '2026-03-11'), [[6 * D, 8 * D + 720]])).toEqual({
			start: '2026-03-10-12:00',
			end: '2026-03-12',
		});
		expect(at(form('2026-03-10', '2026-03-10'), [[6 * D, 9 * D]])).toBe('recorded');
	});
	it.each([
		[form('', '2026-03-10'), 'no-day'],
		[form('2026-03-11', '2026-03-10'), 'backwards'],
		[form('2026-03-10', '2026-03-10', '12:00', '12:00'), 'backwards'],
		[form('2026-03-17', '2026-03-17'), 'after-status'],
		[form('2026-03-16', '2026-03-16', '', '16:00'), 'after-status'],
		[form('2026-02-20', '2026-02-20'), 'before-plan'],
		[form('2026-03-07', '2026-03-08'), 'day-off'],
	])('refuses %o: %s', (f, why) => expect(at(f)).toBe(why));
	it('counts days, not 24 hours, where the clock changes', () => {
		const b = plan('2026-04-10T22:00:00Z', '2026-03-01T23:00:00Z', 'Europe/Berlin');
		expect(
			recordedDates(form('2026-03-28', '2026-03-29'), b.project, b.cal, [], [[0, 90 * D]]),
		).toEqual({
			start: '2026-03-28',
			end: '2026-03-30',
		});
	});
});

describe('recordText', () => {
	const { cal } = plan('2026-03-16T00:00:00Z');
	it('is the days, and the times where they are not whole', () => {
		expect(recordText(cal, 0, D)).toBe('Mar 2');
		expect(recordText(cal, 0, 2 * D)).toBe('Mar 2 – Mar 3');
		expect(recordText(cal, 600, 900)).toBe('Mar 2, 10:00 – 15:00');
		expect(recordText(cal, 600, D + 720)).toBe('Mar 2, 10:00 – Mar 3, 12:00');
	});
});
