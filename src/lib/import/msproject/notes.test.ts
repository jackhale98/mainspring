// SPDX-License-Identifier: GPL-2.0-or-later
// The notes the written files (convert.test.ts) do not have: one small file for each.
import { describe, expect, it } from 'vitest';
import { MAX_NAMES } from './notes';
import { importText, notesOf, planOf } from './testing/fixtures';
import { projectXml, type Xml } from './testing/random';

const day: Xml = [['Duration', 'PT8H0M0S']];
const at = (d: number, hour = '08:00'): string =>
	`2026-03-${String(d).padStart(2, '0')}T${hour}:00`;
const task = (name: string, more: Xml = [], level = 1): Xml => [
	['Name', name],
	['OutlineLevel', level],
	...(more.some(([k]) => k === 'Duration') ? [] : day),
	...more,
];
const link = (uid: number, type = 1, lag = 0): Xml[number] => [
	'PredecessorLink',
	[
		['PredecessorUID', uid],
		['Type', type],
		['LinkLag', lag],
		['LagFormat', 7],
	],
];
const person = (uid: number, more: Xml = []): Xml => [['UID', uid], ['Name', `P${uid}`], ...more];
const uses = (t: number, r: number, units = 1, more: Xml = []): Xml => [
	['TaskUID', t],
	['ResourceUID', r],
	['Units', units],
	['Work', 'PT8H0M0S'],
	...more,
];
interface File {
	readonly head?: Xml;
	readonly calendars?: readonly Xml[];
	readonly people?: readonly Xml[];
	readonly uses?: readonly Xml[];
}
const file = (tasks: readonly Xml[], f: File = {}): string =>
	projectXml([
		['StartDate', at(2)],
		...(f.head ?? []),
		['Calendars', (f.calendars ?? []).map((c) => ['Calendar', c])],
		['Tasks', tasks.map((t, n) => ['Task', [['UID', n + 1], ['ID', n + 1], ...t]])],
		['Resources', (f.people ?? []).map((r) => ['Resource', r])],
		['Assignments', (f.uses ?? []).map((a) => ['Assignment', a])],
	]);
const exception = (from: string, to: string, more: Xml): Xml[number] => [
	'Exceptions',
	[
		[
			'Exception',
			[
				[
					'TimePeriod',
					[
						['FromDate', from],
						['ToDate', to],
					],
				],
				['Name', 'Change'],
				...more,
			],
		],
	],
];
const nine: Xml = [
	['DayWorking', 1],
	[
		'WorkingTimes',
		[
			[
				'WorkingTime',
				[
					['FromTime', '09:00:00'],
					['ToTime', '12:00:00'],
				],
			],
		],
	],
];
const usual: Xml = [
	['UID', 1],
	['Name', 'Usual'],
];
const off: Xml = [['DayWorking', 0]];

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
		{ 'assignment-lost': ['A'] },
	],
	[
		'one id for two',
		file([task('A'), task('B', [['UID', 1]])], { people: [person(1), person(1)] }).replace(
			'<UID>2</UID>',
			'',
		),
		{ 'duplicate-uid': ['B', 'P1'] },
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
