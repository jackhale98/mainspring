// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Random project files for the tests: whole ones Project could write, with every kind of link, constraint,
 * calendar and assignment, and more of what makes a plan hard to schedule than people write. Only tests
 * import it.
 */
import fc from 'fast-check';

/** A node of the file: a value, or children in order. */
export type Xml = readonly (readonly [name: string, value: string | number | null | Xml])[];

const escape = (s: string): string =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const toXml = (x: Xml): string =>
	x
		.map(([name, v]) =>
			v === null
				? ''
				: `<${name}>${typeof v === 'object' ? toXml(v) : escape(String(v))}</${name}>`,
		)
		.join('');

export const projectXml = (x: Xml): string =>
	`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
	`<Project xmlns="http://schemas.microsoft.com/project">${toXml(x)}</Project>`;

const pad = (n: number): string => String(n).padStart(2, '0');
/** A day of the first months of 2026, at some hour. */
const date = (days: number, hour: number, minute = 0): string =>
	`${new Date(Date.UTC(2026, 0, 5 + days)).toISOString().slice(0, 10)}T${pad(hour)}:${pad(minute)}:00`;
const span = (minutes: number): string => `PT${Math.floor(minutes / 60)}H${minutes % 60}M0S`;

const often = <T>(usual: T, other: fc.Arbitrary<T>, weight = 3): fc.Arbitrary<T> =>
	fc.oneof({ weight, arbitrary: fc.constant(usual) }, { weight: 1, arbitrary: other });

const when = fc
	.tuple(
		fc.integer({ min: -20, max: 120 }),
		fc.constantFrom(0, 8, 9, 10, 13, 17),
		often(0, fc.constantFrom(15, 30, 7)),
	)
	.map(([d, h, m]) => date(d, h, m));

const link = (count: number): fc.Arbitrary<Xml> =>
	fc
		.record({
			uid: fc.integer({ min: 1, max: count + 1 }),
			type: often(1, fc.integer({ min: 0, max: 3 }), 2),
			lag: often(0, fc.integer({ min: -9600, max: 24000 })),
			format: often(7, fc.constantFrom(5, 8, 10, 19, 20)),
		})
		.map(({ uid, type, lag, format }) => [
			['PredecessorUID', uid],
			['Type', type],
			['LinkLag', format >= 19 ? lag % 200 : lag],
			['LagFormat', format],
		]);

const task = (count: number) =>
	fc.record({
		name: fc.constantFrom('Design', 'Build', 'Test', 'Review', '1st draft', 'Ärger & co', ''),
		level: fc.integer({ min: 1, max: 4 }),
		minutes: fc.oneof(
			fc.integer({ min: 1, max: 40 }).map((h) => h * 60),
			fc.constantFrom(0, 0, 15, 50, 480, 960, 4800),
		),
		type: fc.constantFrom(0, 0, 1, 2),
		format: often(7, fc.constantFrom(5, 8, 39)),
		milestone: often(0, fc.constant(1), 5),
		manual: often(0, fc.constant(1)),
		constraint: often(0, fc.integer({ min: 1, max: 7 }), 1),
		date: when,
		start: when,
		deadline: often<string | null>(null, when),
		priority: often(500, fc.integer({ min: 0, max: 1000 })),
		percent: often(0, fc.integer({ min: 0, max: 100 })),
		/** In hundredths, and when. */
		fixed: often(0, fc.constantFrom(120000, 1, 9999, -500)),
		accrual: often(3, fc.constantFrom(1, 2)),
		active: often(1, fc.constant(0), 9),
		links: fc.array(link(count), { maxLength: 3 }),
		people: fc.array(
			fc.record({
				uid: fc.integer({ min: 1, max: 5 }),
				units: often(1, fc.constantFrom(0.1, 0.25, 0.5, 2, 0)),
			}),
			{ maxLength: 3 },
		),
	});

const times = (list: readonly (readonly [string, string])[]): Xml => [
	[
		'WorkingTimes',
		list.map(
			([a, b]) =>
				[
					'WorkingTime',
					[
						['FromTime', a],
						['ToTime', b],
					],
				] as const,
		),
	],
];
const hours = fc.constantFrom(
	times([
		['08:00:00', '12:00:00'],
		['13:00:00', '17:00:00'],
	]),
	times([['09:00:00', '13:00:00']]),
	times([['07:30:00', '15:45:00']]),
	times([['00:00:00', '00:00:00']]),
	times([
		['22:00:00', '00:00:00'],
		['00:00:00', '05:00:00'],
	]),
);

const calendar = fc.record({
	week: fc.array(fc.tuple(fc.integer({ min: 1, max: 7 }), often(true, fc.constant(false)), hours), {
		maxLength: 4,
	}),
	off: fc.array(fc.tuple(fc.integer({ min: 0, max: 150 }), fc.integer({ min: 0, max: 12 })), {
		maxLength: 3,
	}),
});

const person = fc.record({
	max: often(1, fc.constantFrom(0.5, 0.2, 3, 1.5)),
	type: often(1, fc.constantFrom(0, 2), 9),
	calendar: often<number>(1, fc.constantFrom(2, 3, 99)),
	rate: often<number | null>(null, fc.constantFrom(50, 0, 0.004, 87.5)),
});

/**
 * Groups in groups with milestones in them, and many links from start to start, also between groups: what
 * TaskJuggler's search for loops stumbles over (loops.ts).
 */
export const nestedProject: fc.Arbitrary<string> = fc
	.array(
		fc.record({
			deeper: fc.constantFrom(1, 1, 1, 0, -1, -1, -2),
			milestone: often(true, fc.constant(false), 2),
			constraint: often(0, fc.constantFrom(1, 1, 1, 2, 3, 4, 5, 6, 7), 3),
			day: fc.integer({ min: 0, max: 20 }),
			links: fc.array(
				fc.record({
					back: fc.integer({ min: 1, max: 6 }),
					type: fc.constantFrom(1, 3, 3, 3),
					lag: often(0, fc.constant(4800), 5),
				}),
				{ maxLength: 2 },
			),
		}),
		{ minLength: 3, maxLength: 12 },
	)
	.map((rows) => {
		let level = 1;
		const tasks = rows.map((t, n): Xml[number] => {
			// All in one group, in which TaskJuggler comes back.
			level = n === 0 ? 1 : Math.max(2, level + t.deeper);
			return [
				'Task',
				[
					['UID', n + 1],
					['ID', n + 1],
					['Name', `T${n + 1}`],
					['OutlineLevel', level],
					['Duration', span(t.milestone ? 0 : 960)],
					['ConstraintType', t.constraint],
					['ConstraintDate', date(t.day, 8)],
					...t.links
						.filter((l) => l.back <= n)
						.map((l): Xml[number] => [
							'PredecessorLink',
							[
								['PredecessorUID', n + 1 - l.back],
								['Type', l.type],
								['LinkLag', l.lag],
								['LagFormat', 7],
							],
						]),
				],
			];
		});
		return projectXml([
			['StartDate', date(0, 8)],
			['Tasks', tasks],
		]);
	});

/** A whole file. */
const plainProject: fc.Arbitrary<string> = fc
	.integer({ min: 1, max: 14 })
	.chain((count) =>
		fc.record({
			start: fc.tuple(fc.integer({ min: 0, max: 20 }), fc.constantFrom(0, 8, 8, 8, 10)),
			fromStart: often(1, fc.constant(0), 9),
			perDay: often(480, fc.constantFrom(450, 1440, 400)),
			status: often<string | null>(null, when),
			tasks: fc.array(task(count), { minLength: count, maxLength: count }),
			people: fc.array(person, { minLength: 5, maxLength: 5 }),
			calendars: fc.array(calendar, { minLength: 3, maxLength: 3 }),
			main: often(1, fc.constantFrom(2, 3)),
		}),
	)
	.map((p) => {
		const assignments = p.tasks.flatMap((t, n) =>
			t.people.map(({ uid, units }): Xml => {
				return [
					['TaskUID', n + 1],
					['ResourceUID', uid],
					['Units', units],
					['Work', span(Math.round(t.minutes * units))],
				];
			}),
		);
		return projectXml([
			['Title', 'Any plan'],
			['ScheduleFromStart', p.fromStart],
			['StartDate', date(...p.start)],
			['MinutesPerDay', p.perDay],
			['StatusDate', p.status],
			['CurrencyCode', 'EUR'],
			['CalendarUID', p.main],
			[
				'Calendars',
				p.calendars.map((c, n) => [
					'Calendar',
					[
						['UID', n + 1],
						['Name', `Calendar ${n + 1}`],
						['BaseCalendarUID', n === 0 ? -1 : 1],
						[
							'WeekDays',
							c.week.map(([day, works, h]) => [
								'WeekDay',
								[['DayType', day], ['DayWorking', works ? 1 : 0], ...(works ? h : [])],
							]),
						],
						[
							'Exceptions',
							c.off.map(([from, days]) => [
								'Exception',
								[
									[
										'TimePeriod',
										[
											['FromDate', date(from, 0)],
											['ToDate', date(from + days, 23, 59)],
										],
									],
									['Name', 'Leave'],
									['Type', 1],
									['DayWorking', 0],
								],
							]),
						],
					],
				]),
			],
			[
				'Tasks',
				p.tasks.map((t, n) => [
					'Task',
					[
						['UID', n + 1],
						['ID', n + 1],
						['Name', t.name],
						['Type', t.type],
						['OutlineLevel', t.level],
						['Priority', t.priority],
						['Start', t.start],
						['Duration', span(t.minutes)],
						['DurationFormat', t.format],
						['Milestone', t.milestone],
						['Manual', t.manual],
						['Active', t.active],
						['ConstraintType', t.constraint],
						['ConstraintDate', t.constraint > 1 ? t.date : null],
						['Deadline', t.deadline],
						['PercentComplete', t.percent],
						['FixedCost', t.fixed],
						['FixedCostAccrual', t.accrual],
						...t.links.map((l) => ['PredecessorLink', l] as const),
					],
				]),
			],
			[
				'Resources',
				p.people.map((r, n) => [
					'Resource',
					[
						['UID', n + 1],
						['ID', n + 1],
						['Name', `Person ${n + 1}`],
						['Type', r.type],
						['MaxUnits', r.max],
						['StandardRate', r.rate],
						['CalendarUID', r.calendar],
					],
				]),
			],
			['Assignments', assignments.map((a) => ['Assignment', a])],
		]);
	});

export const anyProject: fc.Arbitrary<string> = fc.oneof(
	{ weight: 3, arbitrary: plainProject },
	{ weight: 1, arbitrary: nestedProject },
);
