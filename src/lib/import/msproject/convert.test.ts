// SPDX-License-Identifier: GPL-2.0-or-later
// The written files in tests/fixtures/msproject: the plan each becomes is beside it as `.tjp`, read and
// checked by hand against the mapping table of phase-5.md, release 7. `UPDATE_PLANS=1` writes them anew.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBaselines } from '../../baselines/file';
import { applyIntent } from '../../tjp/edit/apply';
import '../../tjp/edit/limits';
import '../../tjp/edit/link-ends';
import { setup, textsAfter } from '../../tjp/edit/testing';
import type { EditIntent } from '../../tjp/edit/types';
import {
	LATE_SHARE,
	FIXTURES,
	importFixture,
	importText,
	notesOf,
	planOf,
	planPath,
	readText,
} from './testing/fixtures';
import { projectXml, type Xml } from './testing/random';

/** What the report says of each. */
const NOTES: Record<string, unknown> = {
	baselines: {},
	constraints: {
		'finish-no-earlier': ['Not finished before'],
		'date-covered': ['Linked, date is met'],
		'late-as-possible': ['Late for nobody'],
	},
	details: {},
	durations: { 'long-milestone': ['Marked as milestone'], rounded: ['Long lunch'] },
	exact: {},
	header: { 'extra-working-time': ['Office: Open Saturday'] },
	'left-out': {
		'external-task': ['Other file'],
		rates: ['Ana Alves'],
		material: ['Concrete'],
		'cost-resource': ['Flights'],
		'material-use': ['Pour concrete: Concrete', 'Pour concrete: Flights'],
		split: ['Interrupted'],
		overtime: ['Overtime: Ana Alves'],
		contour: ['Overtime: Ana Alves'],
		'assignment-delay': ['Overtime: Ana Alves'],
		'link-external': ['Waits for another file'],
		contact: ['Pour concrete'],
		'cost-spread': ['Pour concrete'],
		hyperlink: ['Pour concrete'],
		'task-calendar': ['Pour concrete'],
		'custom-field': ['Region'],
	},
	links: {
		'percent-lag': ['A > Half of A later'],
		lead: ['A > Overlaps A'],
		'start-to-finish': ['A > Starts to finish'],
		'finish-to-finish': ['Short > Ends with short'],
		'link-twice': ['A > In group'],
		'link-group': ['Group > On its group'],
		'link-lost': ['Lost'],
	},
	outline: { inactive: ['Old idea'], unnamed: ['Task 7'] },
	people: { 'person-notes': ['Ana Alves'], 'person-group': ['Ana Alves'] },
	'start-to-start': {},
	work: { 'uneven-work': ['Not even'] },
};

describe('the written files', () => {
	it('all have their notes here', () => expect(Object.keys(NOTES)).toEqual(FIXTURES));

	it.each(FIXTURES)('%s', (name) => {
		const i = importFixture(name);
		if (process.env['UPDATE_PLANS'] === '1') fs.writeFileSync(planPath(name), planOf(i));
		expect(planOf(i)).toBe(fs.readFileSync(planPath(name), 'utf8'));
		expect(notesOf(i)).toEqual(NOTES[name]);
	});

	it('keeps baselines as the app does, with the time the file was saved', () => {
		const i = importFixture('baselines', 'Europe/Berlin');
		const text = i.files.get('plan.baselines.tji') ?? '';
		const at = Date.UTC(2026, 1, 27, 15, 30) / 60_000;
		const all = parseBaselines(text).map((b) => [b.id, b.name, b.at, b.tasks.map((t) => t.id)]);
		expect(all).toEqual([
			['b0', 'Baseline', at, ['draft']],
			['b1', 'Baseline 1', at, ['draft', 'added_later']],
		]);
		expect(text).toContain('# task draft 2026-03-02T07:00Z 2026-03-02T16:00Z "Draft"\n');
	});

	it("gives Project's dates as instants in the zone", () => {
		const { dates } = importFixture('details', 'America/New_York');
		// The clocks go forward on 2026-03-08.
		expect(dates.map((d) => [d.task, d.start])).toEqual([
			['important', '2026-03-02T13:00Z'],
			['started_x', '2026-03-02T13:00Z'],
			['not_started', '2026-03-02T13:00Z'],
			['later', '2026-03-09T12:00Z'],
		]);
	});
});

const file = (tasks: readonly Xml[], more: Xml = []): string =>
	projectXml([
		['StartDate', '2026-03-02T08:00:00'],
		...more,
		[
			'Tasks',
			tasks.map((t, n) => ['Task', [['UID', n + 1], ['ID', n + 1], ['OutlineLevel', 1], ...t]]),
		],
	]);
const day: Xml = [['Duration', 'PT8H0M0S']];
const link = (uid: number, type = 1): Xml[number] => [
	'PredecessorLink',
	[
		['PredecessorUID', uid],
		['Type', type],
	],
];

it('is a plan the app can edit', () => {
	const intents: readonly EditIntent[] = [
		{ type: 'setAttr', task: 'design', attr: 'effort', value: '4d' },
		{ type: 'setAttr', task: 'review', attr: 'priority', value: '600' },
		{ type: 'setLimit', of: 'task', id: 'half_time', limit: 'dailymax', value: '2h' },
		{ type: 'setLimit', of: 'resource', id: 'bo_berg', limit: 'dailymax', value: '6h' },
		{ type: 'setLinkEnds', task: 'design', target: 'survey', from: 'start', to: 'start' },
	];
	let text = planOf(importFixture('exact'));
	for (const intent of intents) {
		const s = setup(text);
		const r = applyIntent(s.snap, s.index, intent);
		expect(r.status, JSON.stringify(intent)).toBe('edit');
		text = textsAfter(s.snap, r)['plan.tjp'] ?? '';
	}
	for (const line of ['effort 4d', 'priority 600', 'dailymax 2h', 'dailymax 6h', 'onstart'])
		expect(text).toContain(line);
});

describe('the head of the plan', () => {
	const head = (zone: string | null, start = '2026-03-02T08:00:00'): string =>
		planOf(
			importText(file([[['Name', 'A'], ...day]]).replace('2026-03-02T08:00:00', start), zone),
		).split('\n  workinghours')[0] ?? '';
	it.each([
		[null, 'project imported_plan "Imported plan" 2026-03-02 +1y {'],
		['Nowhere', 'project imported_plan "Imported plan" 2026-03-02 +1y {'],
		['UTC', 'project imported_plan "Imported plan" 2026-03-02 +1y {\n  timezone "UTC"'],
		[
			'Europe/Berlin',
			'project imported_plan "Imported plan" 2026-03-02 +1y {\n  timezone "Europe/Berlin"',
		],
		[
			'Pacific/Auckland',
			'project imported_plan "Imported plan" 2026-03-02-00:00-+1300 +1y {\n  timezone "Pacific/Auckland"',
		],
		[
			'Australia/Adelaide',
			'project imported_plan "Imported plan" 2026-03-02-00:30-+1030 +1y {\n  timezone "Australia/Adelaide"\n  timingresolution 30min',
		],
	])('in the zone %s', (zone, want) => expect(head(zone)).toBe(want));

	it('starts a task that waits for nothing with the project, not before', () => {
		const text = planOf(
			importText(file([[['Name', 'A'], ...day]]).replace('T08:00:00', 'T13:00:00')),
		);
		expect(text).toContain('  start 2026-03-02-13:00\n  length 1d\n');
	});
});

describe('what would not schedule', () => {
	it('has room for a small share that waits for other work of the same person', () => {
		// 2,000 working days one after the other, 7.7 years.
		const years = /^project .* \+(\d+)y \{$/m.exec(planOf(importText(LATE_SHARE)))?.[1];
		expect(Number(years)).toBeGreaterThanOrEqual(8);
	});

	it('leaves out links in a circle, down the list first', () => {
		const i = importText(
			file([
				[['Name', 'A'], ...day, link(3)],
				[['Name', 'B'], ...day, link(1)],
				[['Name', 'C'], ...day, link(2)],
			]),
		);
		expect(notesOf(i)).toEqual({ 'link-loop': ['C > A'] });
		expect(planOf(i)).toContain('depends !b');
	});

	it('leaves out one that goes round through a group', () => {
		const i = importText(
			file([
				[['Name', 'G'], link(3, 3)],
				[['Name', 'In G'], ['OutlineLevel', 2], ...day],
				[['Name', 'X'], ...day, link(2)],
			]).replace('<OutlineLevel>1</OutlineLevel><Name>In G', '<Name>In G'),
		);
		expect(notesOf(i)).toEqual({ 'link-loop': ['X > G'] });
	});

	it('cuts a chain that is longer than TaskJuggler can follow', () => {
		const chain = Array.from({ length: 1200 }, (_, n): Xml => [
			['Name', 'A'],
			...day,
			...(n > 0 ? [link(n)] : []),
		]);
		expect(importText(file(chain)).notes).toMatchObject([{ kind: 'long-chain', count: 2 }]);
	});

	it('takes the longest tasks out of a plan of centuries', () => {
		const long = Array.from({ length: 30 }, (_, n): Xml => [
			['Name', `T${n}`],
			['Duration', `PT${n % 2 === 0 ? 8 : 40_000}H0M0S`],
			...(n > 0 ? [link(n)] : []),
		]);
		const i = importText(file(long));
		expect(i.notes.map((n) => [n.kind, n.count])).toEqual([['too-long', 15]]);
	});

	it('gives work to a calendar that has none, and no date outside the years TaskJuggler knows', () => {
		const i = importText(
			file(
				[[['Name', 'A'], ...day, ['Deadline', '2150-01-01T08:00:00']]],
				[
					['CalendarUID', 1],
					[
						'Calendars',
						[
							[
								'Calendar',
								[
									['UID', 1],
									['Name', 'Never'],
									[
										'WeekDays',
										[1, 2, 3, 4, 5, 6, 7].map((d) => [
											'WeekDay',
											[
												['DayType', d],
												['DayWorking', 0],
											],
										]),
									],
								],
							],
						],
					],
				],
			),
		);
		expect(notesOf(i)).toEqual({ 'no-working-time': ['Never'], 'date-range': ['A'] });
	});
});

describe('the end of the plan', () => {
	const years = (finish: string): string | undefined =>
		/^project .* \+(\d+)y \{$/m.exec(
			planOf(importText(file([[['Name', 'A'], ...day]], [['FinishDate', finish]]))),
		)?.[1];
	it('is the finish of the file, but not one that is decades away', () => {
		expect(years('2026-03-02T17:00:00')).toBe('1');
		expect(years('2027-02-15T17:00:00')).toBe('2');
		expect(years('2049-12-31T23:59:00')).toBe(years('9999-12-31T00:00:00'));
		expect(Number(years('2049-12-31T23:59:00'))).toBeLessThanOrEqual(2);
	});
});

describe('large files', () => {
	const time = (text: string): number => {
		const from = performance.now();
		readText(text);
		return performance.now() - from;
	};
	it('reads a number of 200,000 digits', () => {
		const digits = '1'.repeat(200_000);
		expect(time(file([[['Name', 'A'], ['Priority', `${digits}x`], ...day]]))).toBeLessThan(2000);
	});

	it('looks for loops, and not for ever: a group with thousands of links and tasks', () => {
		const many = Array.from({ length: 3000 }, (_, n): Xml => [['Name', `T${n}`], ...day]);
		const more = many.map((t): Xml => [...t, ['OutlineLevel', 2]]);
		const group: Xml = [['Name', 'G'], ...many.map((_, n) => link(n + 1))];
		const all = file([...many, group, ...more]).replace(
			/<OutlineLevel>1(<\/OutlineLevel><Name>T\d+<\/Name><Duration>\w+<\/Duration>)<OutlineLevel>2<\/OutlineLevel>/g,
			'<OutlineLevel>2$1',
		);
		const from = performance.now();
		expect(planOf(importText(all))).toContain('task g "G" {\n  depends ');
		expect(performance.now() - from).toBeLessThan(5000);
	});

	it('takes thousands of tasks that are too long out at once', () => {
		const many = Array.from({ length: 40_000 }, (_, n): Xml => [
			['Name', `T${n}`],
			['Duration', `PT${100_000 + n}H0M0S`],
			...(n % 400 > 0 ? [link(n)] : []),
		]);
		const from = performance.now();
		const i = importText(file(many));
		expect(performance.now() - from).toBeLessThan(5000);
		expect(i.notes.find((n) => n.kind === 'too-long')?.count).toBeGreaterThan(39_000);
	});
});

it('is quick with many tasks of one name', () => {
	const many = Array.from({ length: 20_000 }, (): Xml => [['Name', 'Task'], ...day]);
	const text = file(many);
	const from = performance.now();
	expect(planOf(importText(text))).toContain('task task_20000 "Task" {');
	expect(performance.now() - from).toBeLessThan(10_000);
});
