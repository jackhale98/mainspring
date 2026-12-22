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
		expect(recordable(a.project, a.cal)).toEqual({
			first: '2026-03-02',
			last: '2026-03-15',
			until: 14 * D,
		});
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

/** Monday to Friday, 9 to 17, from Monday 2 March. */
const WEEKS: Array<[number, number]> = Array.from({ length: 90 }, (_, d) => d)
	.filter((d) => d % 7 < 5)
	.map((d) => [d * D + 540, d * D + 1020]);

describe('proposed', () => {
	const at = (now: string) => {
		const { project, cal } = plan(now);
		const r = recordable(project, cal)!;
		return (start: number | null, end: number | null, recorded: Array<[number, number]> = []) =>
			proposed(r, cal, { start, end }, recorded, WEEKS);
	};
	const friday = at('2026-03-13T12:00:00Z');
	const monday = at('2026-03-16T00:00:00Z');
	it('is the task’s days up to the status date', () => {
		expect(friday(2 * D + 540, 30 * D)).toEqual(form('2026-03-04', '2026-03-13'));
		expect(friday(2 * D + 540, 4 * D)).toEqual(form('2026-03-04', '2026-03-05'));
	});
	it('ends with the last working day, not the weekend before the status date', () => {
		expect(monday(2 * D + 540, 30 * D)).toEqual(form('2026-03-04', '2026-03-13'));
	});
	it('goes on with the first working day after the records', () => {
		// Recorded through Friday the 6th: Monday the 9th is next.
		expect(friday(2 * D, 30 * D, [[2 * D, 5 * D]])).toEqual(form('2026-03-09', '2026-03-13'));
		// Until noon of the 10th: the rest of that day.
		expect(friday(2 * D, 30 * D, [[2 * D, 8 * D + 720]])).toEqual(form('2026-03-10', '2026-03-13'));
	});
	it('is nothing when no working time is left before the status date', () => {
		expect(monday(2 * D, 30 * D, [[2 * D, 12 * D]])).toBeNull();
	});
	it('is nothing when the task ends with its records', () => {
		expect(monday(0, 3 * D + 1020, [[0, 4 * D]])).toBeNull();
	});
	it('stays within the days there are', () => {
		expect(friday(40 * D, 50 * D)).toEqual(form('2026-03-13', '2026-03-13'));
		expect(friday(null, null)).toEqual(form('2026-03-13', '2026-03-13'));
	});
	it('is nothing for a person who has not worked yet', () => {
		const { project, cal } = plan('2026-03-13T12:00:00Z');
		const r = recordable(project, cal)!;
		expect(proposed(r, cal, { start: 0, end: D }, [], [[30 * D, 31 * D]])).toBeNull();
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
	it.each([
		['Europe/Berlin', '2026-03-01T23:00:00Z', '2026-03-29'],
		['Asia/Jerusalem', '2026-03-01T22:00:00Z', '2026-03-27'],
	])('writes a time as typed on the day the clock changes (%s)', (zone, start, day) => {
		const b = plan('2026-04-10T22:00:00Z', start, zone);
		const f = form(day, day, '09:00', '12:00');
		expect(recordedDates(f, b.project, b.cal, [], [[0, 90 * D]])).toEqual({
			start: `${day}-09:00`,
			end: `${day}-12:00`,
		});
	});
	it('ends with the plan', () => {
		// The plan's end is not a midnight in Berlin.
		const b = plan('2026-07-10T00:00:00Z', '2026-03-01T23:00:00Z', 'Europe/Berlin');
		const f = form('2026-05-29', '2026-06-01');
		expect(recordedDates(f, b.project, b.cal, [], [[0, 90 * D]])).toEqual({
			start: '2026-05-29',
			end: '2026-06-01-02:00',
		});
	});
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
