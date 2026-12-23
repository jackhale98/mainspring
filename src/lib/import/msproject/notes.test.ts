// SPDX-License-Identifier: GPL-2.0-or-later
// The notes the written files (convert.test.ts) do not have: one small file for each.
import { describe, expect, it } from 'vitest';
import { MAX_NAMES } from './notes';
import { importText, notesOf, planOf } from './testing/fixtures';
import {
	at,
	calendar,
	dates,
	exception,
	file,
	link,
	nine,
	off,
	person,
	task,
	usual,
	uses,
	weekDay,
} from './testing/build';
import type { Xml } from './testing/random';

const CASES: readonly (readonly [string, string, Record<string, unknown>])[] = [
	[
		'a constraint and a priority of a group',
		file([
			task('G', [
				['ConstraintType', 2],
				['Priority', 700],
			]),
			task('A', [], 2),
		]),
		{ 'group-priority': ['G'], 'group-constraint': ['G'] },
	],
	[
		'people of a group, a milestone and no share',
		file([task('G'), task('M', [['Duration', 'PT0H0M0S']], 2), task('A', [], 2)], {
			people: [person(1)],
			uses: [uses(1, 1), uses(2, 1).filter(([k]) => k !== 'Work'), uses(3, 1, 0)],
		}),
		{ 'group-people': ['G: P1'], 'milestone-people': ['M: P1'], 'no-units': ['A: P1'] },
	],
	[
		'more than a person has',
		file([task('A')], { people: [person(1)], uses: [uses(1, 1, 2)] }),
		{ 'over-units': ['A: P1'] },
	],
	[
		'work of nobody known',
		file([task('A')], { uses: [uses(1, 7), uses(9, 7)] }),
		{ 'assignment-lost': ['A', 'Person 7'] },
	],
	[
		'one id for two',
		file([task('A'), task('B', [['UID', 1]])], { people: [person(1), person(1)] }).replace(
			'<UID>2</UID>',
			'',
		),
		{ 'duplicate-uid': ['B', 'P1'] },
	],
	[
		'a field used on many tasks, and one without a name',
		file(
			[1, 2, 3].map((n) =>
				task(`T${n}`, [
					[
						'ExtendedAttribute',
						[
							['FieldID', 7],
							['Value', n],
						],
					],
					...(n === 1
						? ([
								[
									'ExtendedAttribute',
									[
										['FieldID', 8],
										['Value', n],
									],
								],
							] as Xml)
						: []),
				]),
			),
			{
				head: [
					[
						'ExtendedAttributes',
						[
							[
								'ExtendedAttribute',
								[
									['FieldID', 7],
									['Alias', 'Region'],
								],
							],
						],
					],
				],
			},
		),
		{ 'custom-field': ['Region', 'Field 8'] },
	],
	['no duration', file([task('A', [['Duration', '']])]), { 'no-duration': ['A'] }],
	[
		'a finish that does not fit, and one behind a link',
		file([
			task('A', [
				['Duration', 'PT80H0M0S'],
				['ConstraintType', 3],
				['ConstraintDate', at(4, '17:00')],
			]),
			task('B', [['ConstraintType', 3], ['ConstraintDate', at(20, '17:00')], link(1)]),
		]),
		{ 'fixed-finish': ['A', 'B'] },
	],
	[
		'a fixed start behind a link',
		file([task('A'), task('B', [['ConstraintType', 2], ['ConstraintDate', at(10)], link(1)])]),
		{ 'fixed-start': ['B'] },
	],
	[
		'a date before that of its group',
		file([
			task('G', [
				['ConstraintType', 4],
				['ConstraintDate', at(9)],
			]),
			task(
				'A',
				[
					['ConstraintType', 2],
					['ConstraintDate', at(4)],
				],
				2,
			),
		]),
		{ 'date-in-group': ['A'] },
	],
	[
		'finish to finish with a task that waits',
		file([task('A'), task('B', [link(1)]), task('C', [link(2, 0)])]),
		{ 'finish-to-finish': ['B > C'] },
	],
	[
		'a lag of centuries',
		file([task('A'), task('B', [link(1, 1, 4800 * 250 * 400)])]),
		{ 'long-lag': ['A > B'] },
	],
	[
		'planned from the finish',
		file([task('A', [['ConstraintType', 1]])], { head: [['ScheduleFromStart', 0]] }),
		{ 'scheduled-from-finish': 1 },
	],
	[
		'notes of the project, a project in it, leveling',
		file([
			[
				['Name', 'Whole'],
				['OutlineLevel', 0],
				['OutlineNumber', '0'],
				['Notes', 'Read me'],
			],
			task('A', [
				['IsSubproject', 1],
				['LevelingDelay', 4800],
			]),
		]),
		{ 'leveling-delay': ['A'], subproject: ['A'], 'project-notes': 1 },
	],
	[
		'a person who never works, one with periods',
		file([task('A')], {
			calendars: [
				usual,
				[
					['UID', 2],
					['Name', 'Never'],
					['WeekDays', [1, 2, 3, 4, 5, 6, 7].map((d) => ['WeekDay', [['DayType', d], ...off]])],
				],
			],
			people: [
				person(1, [['CalendarUID', 2]]),
				person(2, [
					[
						'AvailabilityPeriods',
						[
							['AvailabilityPeriod', off],
							['AvailabilityPeriod', off],
						],
					],
				]),
			],
		}),
		{ 'person-never-works': ['P1'], availability: ['P2'] },
	],
	[
		'a calendar with other weeks and other hours for long',
		file([task('A')], {
			head: [['CalendarUID', 1]],
			calendars: [
				[
					...usual,
					exception(at(9), at(9).replace('-03-', '-07-'), nine),
					['WorkWeeks', [['WorkWeek', off]]],
				],
			],
		}),
		{ 'changed-hours': ['Usual: Change'], 'work-weeks': ['Usual'] },
	],
	[
		'a person who works on a holiday',
		file([task('A')], {
			head: [['CalendarUID', 1]],
			calendars: [
				[...usual, exception(at(9), at(9), off)],
				[['UID', 2], ['Name', 'Own'], ['BaseCalendarUID', 1], exception(at(9), at(9), nine)],
			],
			people: [person(1, [['CalendarUID', 2]])],
		}),
		{ 'works-on-holiday': ['P1'] },
	],
	[
		'times off the step, once for a task with several',
		file(
			[
				task('A'),
				task('B', [
					['Duration', 'PT8H7M0S'],
					['ConstraintType', 4],
					['ConstraintDate', at(9, '08:10')],
					link(1, 1, 100),
				]),
			],
			{ people: [person(1)], uses: [uses(1, 1, 0.33)] },
		),
		{ rounded: ['A', 'B'] },
	],
	[
		'work done at other times or otherwise than planned; not what is as planned',
		file([
			task('Late', [
				['ActualStart', at(5)],
				['ActualFinish', at(5, '17:00')],
				['PercentComplete', 100],
			]),
			task('As planned', [
				['ActualStart', at(2)],
				['ActualFinish', at(2, '17:00')],
				['PercentComplete', 100],
			]),
			task('More work', [
				['ActualStart', at(2)],
				['Work', 'PT8H0M0S'],
				['ActualWork', 'PT6H0M0S'],
				['PercentComplete', 50],
			]),
		]),
		{ actuals: ['Late', 'More work'] },
	],
	[
		'work of nobody, and of people on a fixed duration',
		file(
			[
				task('Nobody', [['Work', 'PT40H0M0S']]),
				task('Fixed', [['Type', 1]]),
				task('Just so', [['Work', 'PT8H0M0S']]),
			],
			{
				people: [person(1)],
				uses: [uses(2, 1).map(([k, v]) => [k, k === 'Work' ? 'PT2H0M0S' : v] as const)],
			},
		),
		{ 'unused-work': ['Nobody', 'Fixed'] },
	],
	[
		'nothing, where someone on a fixed duration has short days or a day off',
		file(
			['Short', 'Away'].map((name) =>
				task(name, [['Type', 1], ['Duration', 'PT40H0M0S'], ...dates(at(2), at(6, '17:00'))]),
			),
			{
				head: [['CalendarUID', 1]],
				calendars: [
					usual,
					calendar(2, 'Short', [
						weekDay(1),
						...[2, 3, 4, 5, 6].map((d) => weekDay(d, ['09:00', '12:00'])),
						weekDay(7),
					]),
					[['UID', 3], ['Name', 'Away'], ['BaseCalendarUID', 1], exception(at(4), at(4), off)],
				],
				people: [person(1, [['CalendarUID', 2]]), person(2, [['CalendarUID', 3]])],
				uses: [15, 32].map((hours, i) =>
					uses(i + 1, i + 1).map(([k, v]) => [k, k === 'Work' ? `PT${hours}H0M0S` : v] as const),
				),
			},
		),
		{},
	],
	[
		'a note on an assignment',
		file([task('A')], { people: [person(1)], uses: [uses(1, 1, 1, [['Notes', 'Call first']])] }),
		{ 'assignment-notes': ['A: P1'] },
	],
	[
		'nobody at 0 %, and one who leaves',
		file([task('A')], {
			people: [
				person(1, [['MaxUnits', 0]]),
				person(2, [
					[
						'AvailabilityPeriods',
						[
							[
								'AvailabilityPeriod',
								[
									['AvailableFrom', '1984-01-01T00:00:00'],
									['AvailableTo', at(20)],
								],
							],
						],
					],
				]),
			],
		}),
		{ 'person-never-works': ['P1'], availability: ['P2'] },
	],
	[
		'a day changed to hours past midnight',
		file([task('A')], {
			head: [['CalendarUID', 1]],
			calendars: [
				[
					...usual,
					exception(at(9), at(9), [
						['DayWorking', 1],
						[
							'WorkingTimes',
							[
								[
									'WorkingTime',
									[
										['FromTime', '22:00:00'],
										['ToTime', '06:00:00'],
									],
								],
							],
						],
					]),
				],
			],
		}),
		{ 'changed-hours': ['Usual: Change'], 'extra-working-time': ['Usual: Change'] },
	],
];

describe('notes', () => {
	it.each(CASES)('%s', (_n, text, want) => expect(notesOf(importText(text))).toEqual(want));

	it('puts tasks below the 40th level on it', () => {
		const deep = Array.from({ length: 50 }, (_, n) => task(`T${n}`, [], n + 1));
		const i = importText(file(deep));
		expect(i.notes).toMatchObject([{ kind: 'outline-depth', count: 10 }]);
		expect(Math.max(...i.dates.map((d) => d.task.split('.').length), 0)).toBeLessThanOrEqual(40);
	});

	it('counts the exceptions a calendar has too many of', () => {
		const all = Array.from({ length: 300 }, () =>
			exception('1980-01-01T00:00:00', '2030-01-01T00:00:00', [['Type', 7], ['Period', 3], ...off]),
		);
		const list = all.flatMap(([, v]) => v as Xml);
		const i = importText(file([task('A')], { calendars: [[...usual, ['Exceptions', list]]] }));
		expect(i.notes).toMatchObject([{ kind: 'too-many-exceptions' }]);
	});

	it('counts what it names: fields, not their values', () => {
		const i = importText(
			file([1, 2, 3].map((n) => task(`T${n}`, [['ExtendedAttribute', [['FieldID', 7]]]]))),
		);
		expect(i.notes).toEqual([{ kind: 'custom-field', count: 1, names: ['Field 7'] }]);
	});

	it('names the first of many, and counts all', () => {
		const i = importText(file(Array.from({ length: 50 }, (_, n) => task(`T${n}`, [link(99)]))));
		expect(i.notes).toMatchObject([{ kind: 'link-lost', count: 50 }]);
		expect(i.notes[0]?.names).toHaveLength(MAX_NAMES);
	});
});

it('keeps text TaskJuggler would read as its own from being that', () => {
	const leave = planOf(
		importText(
			file([task('A')], {
				head: [['CalendarUID', 1]],
				calendars: [[...usual, exception(at(9), at(9), off)]],
				people: [person(1, [['EmailAddress', '$(X)@example.org']])],
			}).replace('>Change<', '>Off ${sum} \\\\<'),
		),
	);
	const text = planOf(
		importText(
			file([task('Pay ${sum} "now" \\', [['Notes', 'a </nowiki> [b] $(HOME)\r\n\r\n* c\u0000']])]),
		),
	);
	expect(text).toContain('task pay_sum_now "Pay $ {sum} \\"now\\" \\ " {');
	expect(leave).toContain('leaves holiday "Off $ {sum} \\\\ " 2026-03-09');
	expect(leave).toContain('email "$ (X)@example.org"');
	expect(text).toContain('note "<nowiki>a < /nowiki> [b] $ (HOME)\n\n* c</nowiki>"');
});
