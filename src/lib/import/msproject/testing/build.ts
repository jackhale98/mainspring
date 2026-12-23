// SPDX-License-Identifier: GPL-2.0-or-later
/** Small project files for a test: Monday 2026-03-02, tasks with ids from 1 on. Only tests import it. */
import { projectXml, type Xml } from './random';

export const day: Xml = [['Duration', 'PT8H0M0S']];
export const at = (d: number, hour = '08:00'): string =>
	`2026-03-${String(d).padStart(2, '0')}T${hour}:00`;
export const task = (name: string, more: Xml = [], level = 1): Xml => [
	['Name', name],
	['OutlineLevel', level],
	...(more.some(([k]) => k === 'Duration') ? [] : day),
	...more,
];
export const link = (uid: number, type = 1, lag = 0, format = 7): Xml[number] => [
	'PredecessorLink',
	[
		['PredecessorUID', uid],
		['Type', type],
		['LinkLag', lag],
		['LagFormat', format],
	],
];
export const person = (uid: number, more: Xml = []): Xml => [
	['UID', uid],
	['Name', `P${uid}`],
	...more,
];
export const uses = (t: number, r: number, units = 1, more: Xml = []): Xml => [
	['TaskUID', t],
	['ResourceUID', r],
	['Units', units],
	['Work', 'PT8H0M0S'],
	...more,
];
export interface File {
	readonly head?: Xml;
	readonly calendars?: readonly Xml[];
	readonly people?: readonly Xml[];
	readonly uses?: readonly Xml[];
}
export const file = (tasks: readonly Xml[], f: File = {}): string =>
	projectXml([
		['StartDate', at(2)],
		...(f.head ?? []),
		['Calendars', (f.calendars ?? []).map((c) => ['Calendar', c])],
		['Tasks', tasks.map((t, n) => ['Task', [['UID', n + 1], ['ID', n + 1], ...t]])],
		['Resources', (f.people ?? []).map((r) => ['Resource', r])],
		['Assignments', (f.uses ?? []).map((a) => ['Assignment', a])],
	]);
export const exception = (from: string, to: string, more: Xml): Xml[number] => [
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
export const nine: Xml = [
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
export const usual: Xml = [
	['UID', 1],
	['Name', 'Usual'],
];
export const off: Xml = [['DayWorking', 0]];

/** The hours of one day of the week, 1 for Sunday; none for a day off. */
export const weekDay = (
	type: number,
	...hours: readonly (readonly [string, string])[]
): Xml[number] => [
	'WeekDay',
	[
		['DayType', type],
		['DayWorking', hours.length > 0 ? 1 : 0],
		[
			'WorkingTimes',
			hours.map(([from, to]) => [
				'WorkingTime',
				[
					['FromTime', `${from}:00`],
					['ToTime', `${to}:00`],
				],
			]),
		],
	],
];
export const calendar = (uid: number, name: string, days: Xml, more: Xml = []): Xml => [
	['UID', uid],
	['Name', name],
	['WeekDays', days],
	...more,
];
/** What Project has for a task, for the comparison of the dates. */
export const dates = (start: string, finish: string): Xml => [
	['Start', start],
	['Finish', finish],
];
export const milestone: Xml = [
	['Duration', 'PT0H0M0S'],
	['Milestone', 1],
];
