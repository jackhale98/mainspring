// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { createTimeZoneHost } from '../../engine/timezone';
import type { GanttCalendar } from '../gantt/ticks';
import { calendarDays, calendarFile, calendarPeople, type CalendarWhat } from './calendar';

const DAY = 1440;
interface T {
	id: string;
	name?: string;
	at: [number, number] | null;
	milestone?: boolean;
	who?: string[];
}
/** A plan that starts on Monday, 2 March 2026, at midnight in UTC. */
function plan(tasks: T[], name = 'Launch', id = 'prj'): ScheduleResult {
	return {
		project: { id, name, start: '2026-03-02T00:00:00Z', timezone: null },
		tasks: tasks.map((t) => ({
			id: t.id,
			name: t.name ?? t.id,
			parent: t.id.includes('.') ? t.id.replace(/\.[^.]*$/, '') : null,
			milestone: t.milestone ?? false,
			scenarios: {
				plan: {
					scheduled: t.at !== null,
					start: t.at?.[0] ?? null,
					end: t.at?.[1] ?? null,
					allocated: t.who ?? [],
				},
			},
		})),
		resources: [
			{ id: 'team', name: 'Team' },
			{ id: 'ann', name: 'Ann' },
			{ id: 'bob', name: 'Bob' },
		],
	} as unknown as ScheduleResult;
}
const calendar = (zone: string | null = null): GanttCalendar => ({
	startEpoch: Date.parse('2026-03-02T00:00:00Z') / 1000,
	env: { zone, zones: createTimeZoneHost() },
});
const input = (result: ScheduleResult, what: CalendarWhat = { kind: 'tasks' }) => ({
	result,
	scenario: 'plan',
	calendar: calendar(),
	what,
});
const AT = new Date('2026-02-01T08:09:10.123Z');
const TASKS: T[] = [
	{ id: 'a', name: 'Build', at: [0, 9 * DAY] },
	{ id: 'a.x', name: 'Design', at: [9 * 60, 2 * DAY], who: ['ann'] },
	{ id: 'a.y', name: 'Code', at: [2 * DAY + 540, 4 * DAY + 1020], who: ['ann', 'bob'] },
	{ id: 'a.z', name: 'Out', at: [5 * DAY, 5 * DAY], milestone: true },
	{ id: 'late', at: null },
];

describe('which days', () => {
	const days = (what: CalendarWhat) =>
		calendarDays(input(plan(TASKS), what)).map((d) => [d.task.id, d.from - 20514, d.to - 20514]);

	it('has every task with dates but no groups, and ends a task on the last day it works', () => {
		// 20514 is 2 March 2026. "Design" ends at midnight: its last day is the one before.
		expect(days({ kind: 'tasks' })).toEqual([
			['a.x', 0, 1],
			['a.y', 2, 4],
			['a.z', 5, 5],
		]);
	});
	it('takes the days of the plan’s own time zone', () => {
		// Midnight in Tokyo is 15:00 UTC the day before.
		const out = plan([{ id: 'm', at: [15 * 60, 15 * 60], milestone: true }]);
		const [day] = calendarDays({ ...input(out), calendar: calendar('Asia/Tokyo') });
		expect(day?.from).toBe(20514 + 1);
	});
	it('has only milestones, or what one person is booked on', () => {
		expect(days({ kind: 'milestones' })).toEqual([['a.z', 5, 5]]);
		expect(days({ kind: 'person', id: 'bob' })).toEqual([['a.y', 2, 4]]);
		expect(calendarPeople(plan(TASKS), 'plan').map((p) => p.id)).toEqual(['ann', 'bob']);
	});
});

describe('the file', () => {
	const text = (r: ScheduleResult, what?: CalendarWhat): string => calendarFile(input(r, what), AT);

	it('is an all-day event that ends the day after its last one', () => {
		expect(text(plan(TASKS), { kind: 'person', id: 'bob' }).split('\r\n')).toEqual([
			'BEGIN:VCALENDAR',
			'VERSION:2.0',
			'PRODID:-//Mainspring//Mainspring//EN',
			'CALSCALE:GREGORIAN',
			'METHOD:PUBLISH',
			'X-WR-CALNAME:Launch',
			'BEGIN:VEVENT',
			expect.stringMatching(/^UID:a\.y\.[0-9a-f]{8}@mainspring$/),
			'DTSTAMP:20260201T080910Z',
			'DTSTART;VALUE=DATE:20260304',
			'DTEND;VALUE=DATE:20260307',
			'SUMMARY:Code',
			'DESCRIPTION:Launch › Build',
			'TRANSP:TRANSPARENT',
			'END:VEVENT',
			'END:VCALENDAR',
			'',
		]);
	});
	it('keeps an event the same when its dates change, and two plans apart', () => {
		const uid = (r: ScheduleResult) => /UID:(.*)\r/.exec(text(r))?.[1];
		const at = (d: number): T[] => [{ id: 'a', at: [d * DAY, (d + 1) * DAY] }];
		expect(uid(plan(at(1)))).toBe(uid(plan(at(7))));
		expect(uid(plan(at(1), 'Other'))).not.toBe(uid(plan(at(1))));
	});
	it('escapes what the format uses, and folds long lines between characters', () => {
		const name = `Paint; walls, doors \\ frames\nand ${'é€😀'.repeat(30)}`;
		const out = text(plan([{ id: 'a', name, at: [0, DAY] }]));
		for (const line of out.split('\r\n'))
			expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
		const joined = out.replaceAll('\r\n ', '');
		expect(joined).toContain(
			`SUMMARY:Paint\\; walls\\, doors \\\\ frames\\nand ${'é€😀'.repeat(30)}\r\n`,
		);
	});
	it('cannot be broken out of by a name', () => {
		const out = text(plan([{ id: 'a', name: 'x\r\nEND:VEVENT\rBEGIN:VALARM\u0000', at: [0, 1] }]));
		expect(out.match(/^(BEGIN|END):.*$/gm)).toHaveLength(4);
	});
});
