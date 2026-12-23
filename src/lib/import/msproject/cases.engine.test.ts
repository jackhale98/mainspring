// SPDX-License-Identifier: GPL-2.0-or-later
// Files that once became a plan TaskJuggler refused, or one with other dates and no word about it. Each is
// scheduled by the engine: what the plan says, what the notes say, and which dates the report has.
import { describe, expect, it, vi } from 'vitest';
import {
	at,
	calendar,
	dates,
	exception,
	file,
	link,
	milestone,
	off,
	person,
	task,
	uses,
	weekDay,
	type File,
} from './testing/build';
import { changesOf, NO_ENGINE, refused, schedule } from './testing/engine';
import { importText, notesOf, planOf } from './testing/fixtures';
import type { Xml } from './testing/random';

vi.setConfig({ testTimeout: 120_000 });

const long = (hours: number): Xml => [['Duration', `PT${hours}H0M0S`]];
const from = (start: string): File => ({ head: [['StartDate', start]] });
/** `StartDate` once, as `file` has its own. */
const xml = (tasks: readonly Xml[], f: File = {}): string => {
	const text = file(tasks, f);
	const all = text.match(/<StartDate>[^<]*<\/StartDate>/g) ?? [];
	return all.length > 1 ? text.replace(all[0] ?? '', '') : text;
};
const SHIFT = [2, 3, 4, 5, 6].map((d) => weekDay(d, ['08:00', '12:00'], ['13:00', '17:00']));
const office = calendar(1, 'Office', [weekDay(1), ...SHIFT, weekDay(7)]);
const weekend = calendar(2, 'Weekend', [
	weekDay(1, ['08:00', '16:00']),
	...[2, 3, 4, 5, 6].map((d) => weekDay(d)),
	weekDay(7, ['08:00', '16:00']),
]);

async function run(text: string, zone: string | null = null) {
	const i = importText(text, zone);
	const r = await schedule(i);
	expect(refused(r), planOf(i)).toEqual([]);
	return { plan: planOf(i), notes: notesOf(i), moved: changesOf(r, i), r };
}

describe.skipIf(NO_ENGINE)('start to start from a group with a milestone in it', () => {
	it.each<readonly [string, readonly Xml[], string, Record<string, unknown>]>([
		[
			'goes to the milestone the group starts with',
			[
				task('Phase'),
				task('Prepare', [], 2),
				task('Kick-off', milestone, 3),
				task('Work', [...long(16), link(3)], 3),
				task('Phase started', [...milestone, link(2, 3)], 2),
			],
			'depends phase.prepare.kick_off\n',
			{},
		],
		[
			'keeps its lag',
			[
				task('Program'),
				task('Design', [], 2),
				task('Kick-off', milestone, 3),
				task('Draw', [...long(24), link(3)], 3),
				task('Build', [link(2, 3, 4800)], 2),
				task('Pour', long(24), 3),
				task('Built', [...milestone, link(6)], 3),
			],
			'depends program.design.kick_off { gaplength 1d }\n',
			{},
		],
		[
			'is left out when nothing in the group can stand for its start',
			[
				task('Phase'),
				task('Prepare', [], 2),
				task('Work', long(16), 3),
				task('Done', [...milestone, link(3)], 3),
				task('Phase started', [...milestone, link(2, 3)], 2),
			],
			'task phase_started "Phase started" {\n    milestone\n  }',
			{ 'group-start': ['Prepare > Phase started'] },
		],
	])('%s', async (_n, tasks, line, notes) => {
		const x = await run(xml(tasks));
		expect(x.plan).toContain(line);
		expect(x.notes).toEqual(notes);
	});
});

describe.skipIf(NO_ENGINE)('dates', () => {
	it('leaves a task alone that ends with another', async () => {
		const x = await run(
			xml([
				task('Write', [...long(16), ...dates(at(2), at(3, '17:00'))]),
				task('Review', [...long(40), link(1, 0), ...dates(at(2), at(6, '17:00'))]),
				task('Other', [...long(16), link(1), ...dates(at(4), at(5, '17:00'))]),
			]),
		);
		expect(x.plan).not.toContain('precedes');
		expect(x.notes).toEqual({ 'finish-to-finish': ['Write > Review'] });
		expect(x.moved).toEqual({});
	});

	it('plans nothing back that waits for a task that cannot be', async () => {
		const late: Xml = [['ConstraintType', 1]];
		const x = await run(
			xml([
				task('A', [...long(16), ...late]),
				task('B', [...milestone, ...late, link(1)]),
				task('C', [...milestone, ...late, link(2)]),
			]),
		);
		expect(x.plan).toContain('milestone\n  depends !a\n');
		expect(x.notes).toEqual({ 'late-as-possible': ['A', 'B', 'C'] });
	});

	it('compares by the working time of the people on a task', async () => {
		const x = await run(
			xml(
				[
					task('Servers', dates(at(7), at(7, '16:00'))),
					task('Desks', dates(at(7), at(7, '16:00'))),
				],
				{
					...from(at(6)),
					calendars: [office, weekend],
					people: [person(1, [['CalendarUID', 2]])],
					uses: [uses(1, 1), uses(2, 1)],
				},
			),
		);
		// One after the other, so the second is on Sunday; the project has no working time in between.
		expect(x.moved).toEqual({ desks: '03-08 08:00 > 03-08 16:00' });
	});

	it('compares elapsed time to the minute', async () => {
		const cure: Xml = [
			['Duration', 'PT20H0M0S'],
			['DurationFormat', 8],
		];
		const x = await run(
			xml(
				[
					task('Pour', dates(at(6), at(6, '17:00'))),
					task('Cure', [...cure, link(1), ...dates(at(6, '19:00'), at(7, '15:00'))]),
				],
				from(at(6)),
			),
		);
		expect(x.moved).toEqual({ cure: '03-06 17:00 > 03-07 13:00' });
	});

	it('takes the start of a summary task planned by hand', async () => {
		const x = await run(
			xml([
				task('Phase 2', [
					['Manual', 1],
					['ManualStart', at(16)],
					['ManualFinish', at(20, '17:00')],
					...dates(at(16), at(20, '17:00')),
				]),
				task('In it', dates(at(16), at(16, '17:00')), 2),
				task('After', [link(1), ...dates(at(23), at(23, '17:00'))]),
			]),
		);
		expect(x.plan).toContain('task phase_2 "Phase 2" {\n  start 2026-03-16-08:00\n');
		expect(x.notes).toEqual({ 'manual-summary': ['Phase 2'] });
		expect(x.moved).toEqual({
			phase_2: '03-16 08:00 > 03-16 17:00',
			after: '03-16 17:00 > 03-17 17:00',
		});
	});

	it('counts a lag in elapsed percent day and night', async () => {
		const x = await run(xml([task('A', long(16)), task('B', [link(1, 1, 50, 20)])]));
		expect(x.plan).toContain('depends !a { gapduration 8h }');
	});
});

describe.skipIf(NO_ENGINE)('working time', () => {
	it('gives someone who joins later their time off until then', async () => {
		const joins: Xml = [
			['MaxUnits', 1],
			[
				'AvailabilityPeriods',
				[
					[
						'AvailabilityPeriod',
						[
							['AvailableFrom', at(16, '00:00')],
							['AvailableTo', '2049-12-31T23:59:00'],
							['AvailableUnits', 1],
						],
					],
				],
			],
		];
		const x = await run(
			xml([task('A', dates(at(16), at(16, '17:00')))], {
				people: [person(1, joins)],
				uses: [uses(1, 1)],
			}),
		);
		expect(x.plan).toContain('leaves annual "Not available yet" 2026-03-02 - 2026-03-16');
		expect(x.notes).toEqual({});
		expect(x.moved).toEqual({});
	});

	it('has a day of 7 h 36 min, with whole days as whole days', async () => {
		const days = [2, 3, 4, 5, 6].map((d) => weekDay(d, ['08:00', '12:00'], ['12:30', '16:06']));
		const x = await run(
			xml(
				[
					task('A', [['Duration', 'PT15H12M0S'], ...dates(at(2), at(3, '16:06'))]),
					task('B', [['Duration', 'PT7H36M0S'], link(1), ...dates(at(4), at(4, '16:06'))]),
				],
				{
					head: [
						['CalendarUID', 1],
						['MinutesPerDay', 456],
					],
					calendars: [calendar(1, 'Belgium', [weekDay(1), ...days, weekDay(7)])],
				},
			),
		);
		expect(x.plan).toContain('dailyworkinghours 7.5833\n');
		expect(x.plan).toContain('length 2d\n');
		expect(x.notes).toEqual({ rounded: ['Belgium'] });
		expect(Object.keys(x.moved)).toEqual([]);
	});

	it('divides a night over two days', async () => {
		const nights = [2, 3, 4, 5, 6].map((d) => weekDay(d, ['22:00', '06:00']));
		const x = await run(
			xml([task('A', [...long(16), ...dates(at(2, '22:00'), at(4, '06:00'))])], {
				head: [['CalendarUID', 1]],
				calendars: [calendar(1, 'Night', [weekDay(1), ...nights, weekDay(7)])],
			}),
		);
		expect(x.plan).toContain('workinghours tue - fri 0:00 - 6:00, 22:00 - 24:00');
		expect(x.moved).toEqual({});
	});

	it('begins with the project where clocks are half an hour off', async () => {
		const all = [1, 2, 3, 4, 5, 6, 7].map((d) => weekDay(d, ['00:00', '00:00']));
		const x = await run(
			xml([task('A', [...long(24), ...dates(at(6, '00:00'), at(7, '00:00'))])], {
				head: [
					['StartDate', at(6, '00:00')],
					['CalendarUID', 1],
				],
				calendars: [calendar(1, '24 hours', all)],
			}),
			'Asia/Kolkata',
		);
		expect(x.moved).toEqual({});
	});

	it('has half an hour as its step in Lord Howe, whose clocks change by that', async () => {
		const x = await run(
			xml([
				task('A', [
					['ConstraintType', 4],
					['ConstraintDate', '2026-06-10T08:00:00'],
				]),
			]),
			'Australia/Lord_Howe',
		);
		expect(x.plan).toContain('timingresolution 30min');
	});

	it('has a holiday on a Saturday for those who work on Saturdays', async () => {
		const six = [weekDay(1), ...SHIFT, weekDay(7, ['08:00', '12:00'], ['13:00', '17:00'])];
		const holiday = exception(at(7), at(7), off);
		/** 17:00 on a day of March, in minutes since the project's start on the 2nd. */
		const end = (day: number): number => ((day - 2) * 24 + 17) * 60;
		const file = (more: Xml): string =>
			xml([task('Six days', long(48)), task('Office', long(48))], {
				head: [['CalendarUID', 1]],
				calendars: [[...office, holiday], calendar(2, 'Six', six, more)],
				people: [person(1, [['CalendarUID', 2]]), person(2, [['CalendarUID', 1]])],
				uses: [1, 2].map((n) =>
					uses(n, n).map(([k, v]) => [k, k === 'Work' ? 'PT48H0M0S' : v] as const),
				),
			});
		// Theirs stands on the project's, or has the day itself.
		for (const more of [[['BaseCalendarUID', 1]] satisfies Xml, [holiday] satisfies Xml]) {
			const x = await run(file(more), 'UTC');
			expect(x.plan.split('2026-03-07').length - 1).toBe(1);
			expect(x.plan).toContain('leaves annual "Change" 2026-03-07');
			expect(x.r.tasks.map((t) => t.scenarios['plan']?.end)).toEqual([end(9), end(9)]);
			expect(x.notes).toEqual({});
		}
		// Who works then in the file does so here, and that is no news.
		const works = await run(file([]), 'UTC');
		expect(works.plan).not.toContain('2026-03-07');
		expect(works.r.tasks[0]?.scenarios['plan']?.end).toBe(end(7));
	});

	it('shares a calendar of many days off, with hours and own leave as they were', async () => {
		const day = (n: number): string => new Date(Date.UTC(2026, 2, 3 + 2 * n)).toISOString();
		const many = Array.from({ length: 100 }, (_, n) =>
			exception(`${day(n).slice(0, 10)}T00:00:00`, `${day(n).slice(0, 10)}T23:59:00`, off),
		).flatMap(([, v]) => v as Xml);
		const text = (n: number): string =>
			xml([task('A', long(80))], {
				calendars: [
					office,
					calendar(
						2,
						'Plant',
						[weekDay(1), weekDay(2, ['06:00', '14:00']), ...SHIFT.slice(1), weekDay(7)],
						[['Exceptions', many]],
					),
					...Array.from({ length: n }, (_, i): Xml => [
						['UID', 10 + i],
						['Name', `P${i}`],
						['BaseCalendarUID', 2],
						exception(at(10), at(10), off),
					]),
				],
				people: Array.from({ length: n }, (_, i) => person(i + 1, [['CalendarUID', 10 + i]])),
				uses: [uses(1, 1).map(([k, v]) => [k, k === 'Work' ? 'PT80H0M0S' : v] as const)],
			});
		const [few, all] = [await run(text(2)), await run(text(30))];
		expect(few.plan).not.toContain('shift');
		expect(all.plan).toContain('shift plant "Plant" {\n');
		expect(all.plan).toContain('  shifts plant\n  leaves annual "Change" 2026-03-10\n');
		expect(all.plan.split('2026-03-03').length - 1).toBe(1);
		const end = (x: typeof all) => x.r.tasks[0]?.scenarios['plan']?.end;
		expect(end(all)).toBe(end(few));
	});
});
