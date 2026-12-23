// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { readProject } from './read';
import { fixtureBytes, readText } from './testing/fixtures';
import { projectXml } from './testing/random';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const reason = (b: Uint8Array | string): string => {
	const r = readProject(typeof b === 'string' ? bytes(b) : b);
	return r.ok ? 'ok' : r.reason;
};
const task = (name: string, rest = ''): string =>
	`<Task><UID>1</UID><Name>${name}</Name><OutlineLevel>1</OutlineLevel>${rest}</Task>`;
const project = (inside: string): string =>
	`<Project xmlns="http://schemas.microsoft.com/project">${inside}</Project>`;
const names = (text: string): string[] => readText(text).tasks.map((t) => t.name);

describe('files that are none', () => {
	it.each([
		['an .mpp', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), 'mpp'],
		['nothing', '', 'empty'],
		['white space', ' \n\t', 'empty'],
		['a zip', 'PK\u0003\u0004 and so on', 'not-xml'],
		['a tag that ends another', project('<Tasks></Task>'), 'not-xml'],
		['a document type', `<!DOCTYPE p [<!ENTITY a "b">]>${project(task('&a;'))}`, 'not-xml'],
		['a web page', '<html><body>Project</body></html>', 'not-project'],
		[
			'an MSBuild project',
			'<Project xmlns="http://schemas.microsoft.com/developer/msbuild/2003"/>',
			'not-project',
		],
		['a Project of nobody', '<Project><Target/></Project>', 'not-project'],
		['very deep XML', `${'<a>'.repeat(100_000)}`, 'not-project'],
		['a project without tasks', project('<Tasks/>'), 'empty'],
		[
			'only tasks that are switched off',
			project(`<Tasks>${task('A', '<Active>0</Active>')}</Tasks>`),
			'empty',
		],
		['text cut in a tag', project(`<Tasks>${task('A')}`).slice(0, -5), 'cut-off'],
		['text cut in a comment', '<?xml version="1.0"?><!-- a project', 'cut-off'],
	])('%s', (_n, text, want) => expect(reason(text)).toBe(want));

	it('says so wherever a file is cut', () => {
		const all = fixtureBytes('outline');
		const end = all.length - '</Project>\n'.length;
		const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<P'.length;
		for (let n = head; n < end; n += 7) expect(reason(all.slice(0, n)), `${n}`).toBe('cut-off');
	});
});

describe('the text of a file', () => {
	it('reads UTF-16 and other encodings by their mark or declaration', () => {
		const text = `<?xml version="1.0" encoding="UTF-16"?>${project(`<Tasks>${task('Größe')}</Tasks>`)}`;
		const wide = (little: boolean, mark: boolean): Uint8Array => {
			const s = (mark ? '\ufeff' : '') + text;
			const view = new DataView(new ArrayBuffer(s.length * 2));
			for (let i = 0; i < s.length; i++) view.setUint16(2 * i, s.charCodeAt(i), little);
			return new Uint8Array(view.buffer);
		};
		for (const b of [wide(true, true), wide(false, true), wide(true, false), wide(false, false)]) {
			const r = readProject(b);
			expect(r.ok && r.project.tasks[0]?.name).toBe('Größe');
		}
		const latin = text.replace('UTF-16', 'windows-1252');
		const r = readProject(Uint8Array.from(latin, (c) => c.charCodeAt(0)));
		expect(r.ok && r.project.tasks[0]?.name).toBe('Größe');
	});

	it('reads entities, CDATA and comments, and takes no entity it does not know', () => {
		const inside = `<Tasks>${task('A &amp; B &lt;&#228;&#x1F600;&gt; &nope;')}<!-- <Task> -->${task('<![CDATA[<b> & c]]>')}</Tasks>`;
		expect(names(project(inside))).toEqual(['A & B <ä😀> &nope;', '<b> & c']);
	});

	it('drops prefixes, and needs no namespace when there are tasks', () => {
		const p = `<p:Project xmlns:p="http://schemas.microsoft.com/project"><p:Tasks><p:Task><p:Name>A</p:Name></p:Task></p:Tasks></p:Project>`;
		expect(names(p)).toEqual(['A']);
		expect(names(`<Project><Tasks>${task('A')}</Tasks></Project>`)).toEqual(['A']);
	});
});

describe('values', () => {
	const only = (rest: string) => readText(project(`<Tasks>${task('A', rest)}</Tasks>`)).tasks[0];
	it('reads durations, dates and lags, and what does not read is null', () => {
		expect(only('<Duration>PT12H30M0S</Duration><DurationFormat>8</DurationFormat>')).toMatchObject(
			{
				duration: 750,
				elapsed: true,
			},
		);
		expect(only('<Duration>eight</Duration><Start>2026-02-30T08:00:00</Start>')).toMatchObject({
			duration: null,
			start: null,
		});
		const link = (lag: number, format: number): string =>
			`<PredecessorLink><PredecessorUID>7</PredecessorUID><LinkLag>${lag}</LinkLag><LagFormat>${format}</LagFormat></PredecessorLink>`;
		expect(only(link(4800, 7) + link(4800, 40) + link(50, 19))?.links).toMatchObject([
			{ type: 'fs', lag: 480, percent: false, elapsed: false },
			{ type: 'fs', lag: 480, percent: false, elapsed: true },
			{ type: 'fs', lag: 50, percent: true, elapsed: false },
		]);
	});

	it('takes the dates of a task planned by hand from its own fields', () => {
		const t = only(
			'<Manual>1</Manual><Start>2026-03-02T08:00:00</Start><ManualStart>2026-03-03T08:00:00</ManualStart>',
		);
		expect(t?.start).toBe(Date.UTC(2026, 2, 3, 8) / 60_000);
	});

	it('adds up the work by the day where an assignment has no total', () => {
		const day = (n: number, hours: number): string =>
			`<TimephasedData><Type>1</Type><Start>2026-03-0${n}T08:00:00</Start><Finish>2026-03-0${n + 1}T08:00:00</Finish><Value>PT${hours}H0M0S</Value></TimephasedData>`;
		const x = project(
			`<Tasks>${task('A')}</Tasks><Assignments><Assignment><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID>${day(2, 8)}${day(3, 0)}${day(4, 4)}</Assignment></Assignments>`,
		);
		const [a] = readText(x).assignments;
		expect(a?.work).toBe(720);
		expect(a?.gaps).toHaveLength(1);
	});
});

describe('exceptions of a calendar', () => {
	const days = (
		fields: readonly (readonly [string, string | number])[],
		from: string,
		to: string,
	) => {
		const text = projectXml([
			[
				'Tasks',
				[
					[
						'Task',
						[
							['Name', 'A'],
							['OutlineLevel', 1],
						],
					],
				],
			],
			[
				'Calendars',
				[
					[
						'Calendar',
						[
							['UID', 1],
							[
								'Exceptions',
								[
									[
										'Exception',
										[
											[
												'TimePeriod',
												[
													['FromDate', `${from}T00:00:00`],
													['ToDate', `${to}T23:59:00`],
												],
											],
											...fields,
											['DayWorking', 0],
										],
									],
								],
							],
						],
					],
				],
			],
		]);
		const iso = (d: number): string => new Date(d * 86_400_000).toISOString().slice(5, 10);
		return readText(text).calendars[0]?.exceptions.map((e) =>
			e.from === e.to ? iso(e.from) : `${iso(e.from)}..${iso(e.to)}`,
		);
	};
	it.each([
		['one range', [['Type', 1]], '2026-03-04', '2026-03-06', ['03-04..03-06']],
		[
			'every third day',
			[
				['Type', 7],
				['Period', 3],
			],
			'2026-03-01',
			'2026-03-08',
			['03-01', '03-04', '03-07'],
		],
		[
			'Mondays and Fridays of every other week',
			[
				['Type', 6],
				['Period', 2],
				['DaysOfWeek', 34],
			],
			'2026-03-02',
			'2026-03-20',
			['03-02', '03-06', '03-16', '03-20'],
		],
		[
			'the 31st of each month',
			[
				['Type', 4],
				['MonthDay', 31],
			],
			'2026-01-01',
			'2026-06-30',
			['01-31', '03-31', '05-31'],
		],
		[
			'the last Friday of every second month',
			[
				['Type', 5],
				['Period', 2],
				['MonthItem', 8],
				['MonthPosition', 4],
			],
			'2026-01-01',
			'2026-06-30',
			['01-30', '03-27', '05-29'],
		],
		[
			'a day of each year',
			[
				['Type', 2],
				['Month', 11],
				['MonthDay', 25],
			],
			'2026-01-01',
			'2027-12-31',
			['12-25', '12-25'],
		],
		[
			'the first Monday of May',
			[
				['Type', 3],
				['Month', 4],
				['MonthItem', 4],
				['MonthPosition', 0],
			],
			'2026-01-01',
			'2027-12-31',
			['05-04', '05-03'],
		],
	] as const)('%s', (_n, fields, from, to, want) => expect(days(fields, from, to)).toEqual(want));

	it('reads the older form of Project 2003, and one that ends before it starts not at all', () => {
		const day = `<WeekDay><DayType>0</DayType><DayWorking>0</DayWorking><TimePeriod><FromDate>2026-03-04T00:00:00</FromDate><ToDate>2026-03-05T23:59:00</ToDate></TimePeriod></WeekDay>`;
		const bad = day.replace('03-04', '03-09');
		const x = project(
			`<Calendars><Calendar><UID>1</UID><WeekDays>${bad}${day}</WeekDays></Calendar></Calendars><Tasks>${task('A')}</Tasks>`,
		);
		expect(readText(x).calendars[0]?.exceptions).toHaveLength(1);
	});
});
