// SPDX-License-Identifier: GPL-2.0-or-later
// Unit tests for engine/golden/cross-check-rows.mjs: the parser for the CSV that tj3 writes
// from cross-check.tji, and the rows that report should hold for a golden's result (dates,
// precursors, completion and gauge). Split from record-lib.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	CROSS_CHECK_HEADER,
	csvLinkRows,
	csvRows,
	expectedLinkRows,
	expectedRows,
	linkRowDiffs,
	parseCsv,
	rowDiffs,
	withoutScheduleColumns,
} from '../../engine/golden/cross-check-rows.mjs';
import { minutesToIso } from '../../engine/golden/lib.mjs';

describe('parseCsv', () => {
	it('reads quoted, empty and unquoted fields', () => {
		const text =
			'"Scenario";"Id";"Start";"End"\n"Plan";"a.b";"2026-01-05T08:00:00Z";""\n"Delayed";"";Error;5\n';
		expect(parseCsv(text)).toEqual([
			['Scenario', 'Id', 'Start', 'End'],
			['Plan', 'a.b', '2026-01-05T08:00:00Z', ''],
			['Delayed', '', 'Error', '5'],
		]);
	});

	it('handles doubled quotes, separators and line breaks inside quotes', () => {
		expect(parseCsv('"say ""hi"";now";"two\nlines"')).toEqual([['say "hi";now', 'two\nlines']]);
	});
});

const none = { depends: [], precedes: [], complete: null, expectedComplete: 0, gauge: 'on' };
const result = {
	ok: true,
	project: {
		start: '2026-01-05T00:00:00Z',
		scenarios: [
			{ id: 'plan', name: 'Plan', active: true },
			{ id: 'off', name: 'Off', active: false },
			{ id: 'delayed', name: 'Delayed', active: true },
		],
	},
	tasks: [
		{
			id: 'top',
			scenarios: {
				plan: { start: 480, end: 3840, ...none, expectedComplete: 50.9, gauge: 'behind' },
				delayed: { start: 480, end: null, ...none },
			},
		},
		{
			id: 'top.x',
			scenarios: {
				plan: { start: 480, end: 960, ...none, complete: 40.5 },
				delayed: { start: 480, end: 960, ...none, complete: 40.5, gauge: 'ahead' },
			},
		},
		{
			id: 'top.y',
			scenarios: {
				plan: {
					start: 960,
					end: 1440,
					depends: [{ task: 'top.x', onEnd: true }],
					precedes: [{ task: 'top.z', onEnd: true }],
					complete: null,
					expectedComplete: 100,
					gauge: 'on',
				},
				delayed: {
					start: 960,
					end: 1440,
					depends: [{ task: 'top.x', onEnd: false }],
					precedes: [],
					complete: 0,
					expectedComplete: 0,
					gauge: 'unknown',
				},
			},
		},
		{
			id: 'top.z',
			scenarios: {
				plan: {
					start: 1440,
					end: 1920,
					depends: [{ task: 'top.x', onEnd: true }],
					precedes: [],
					complete: null,
					expectedComplete: 0,
					gauge: 'on',
				},
				delayed: { start: 1440, end: 1920, ...none },
			},
		},
	],
};

const header = CROSS_CHECK_HEADER.map((h) => `"${h}"`).join(';');
const csv = parseCsv(
	[
		header,
		'"Plan";"top";"2026-01-05T08:00:00Z";"2026-01-07T16:00:00Z";"";"behind schedule";"50%"',
		'"Delayed";"";"2026-01-05T08:00:00Z";"Error";"";"on schedule";"0%"',
		'"Plan";"top.x";"2026-01-05T08:00:00Z";"2026-01-05T16:00:00Z";"";"on schedule";"40%"',
		'"Delayed";"";"2026-01-05T08:00:00Z";"2026-01-05T16:00:00Z";"";"ahead of schedule";"40%"',
		'"Plan";"top.y";"2026-01-05T16:00:00Z";"2026-01-06T00:00:00Z";"top.x ]->[";"on schedule";"100%"',
		'"Delayed";"";"2026-01-05T16:00:00Z";"2026-01-06T00:00:00Z";"top.x [->[";"unknown";"0%"',
		'"Plan";"top.z";"2026-01-06T00:00:00Z";"2026-01-06T08:00:00Z";"top.y ]->], top.x ]->[";"on schedule";"0%"',
		'"Delayed";"";"2026-01-06T00:00:00Z";"2026-01-06T08:00:00Z";"";"on schedule";"0%"',
		'',
	].join('\n'),
);

describe('cross-check rows', () => {
	it('builds one row per task and active scenario', () => {
		expect(expectedRows(result)).toEqual([
			'Plan | top | 2026-01-05T08:00:00Z | 2026-01-07T16:00:00Z',
			'Delayed | top | 2026-01-05T08:00:00Z | ',
			'Plan | top.x | 2026-01-05T08:00:00Z | 2026-01-05T16:00:00Z',
			'Delayed | top.x | 2026-01-05T08:00:00Z | 2026-01-05T16:00:00Z',
			'Plan | top.y | 2026-01-05T16:00:00Z | 2026-01-06T00:00:00Z',
			'Delayed | top.y | 2026-01-05T16:00:00Z | 2026-01-06T00:00:00Z',
			'Plan | top.z | 2026-01-06T00:00:00Z | 2026-01-06T08:00:00Z',
			'Delayed | top.z | 2026-01-06T00:00:00Z | 2026-01-06T08:00:00Z',
		]);
	});

	it('carries task ids forward and maps non-dates to null', () => {
		expect(csvRows(csv)).toEqual(expectedRows(result));
		expect(rowDiffs(expectedRows(result), csvRows(csv))).toEqual([]);
	});

	it('reports a one-minute difference', () => {
		const shifted = structuredClone(result);
		const x = shifted.tasks[1];
		if (x?.scenarios['plan']) x.scenarios['plan'].end = 961;
		expect(rowDiffs(expectedRows(shifted), csvRows(csv))).toEqual([
			'row 3: serializer Plan | top.x | 2026-01-05T08:00:00Z | 2026-01-05T16:01:00Z; ' +
				'report Plan | top.x | 2026-01-05T08:00:00Z | 2026-01-05T16:00:00Z',
		]);
	});

	it('reports missing and extra rows', () => {
		expect(rowDiffs(['a', 'b'], ['a'])).toEqual(['row 2: serializer b; report (none)']);
		expect(rowDiffs([], ['a'])).toEqual(['row 1: serializer (none); report a']);
	});

	it('rejects an unexpected header', () => {
		expect(() => csvRows([['Id', 'Start']])).toThrow(/unexpected cross-check CSV header/);
		expect(() => csvRows([['Scenario', 'Id', 'Start', 'End']])).toThrow(/header/);
		expect(() => csvLinkRows([['Scenario', 'Id', 'Start', 'End']])).toThrow(/header/);
	});

	it('has no rows without a project', () => {
		expect(expectedRows({ project: null, tasks: [] })).toEqual([]);
		expect(expectedLinkRows({ project: null, tasks: [] })).toEqual([]);
	});

	it('converts minutes to ISO instants', () => {
		expect(minutesToIso('2026-01-05T00:00:00Z', 1980)).toBe('2026-01-06T09:00:00Z');
		expect(minutesToIso('2026-01-05T00:00:00Z', null)).toBeNull();
	});
});

describe('cross-check dependency and completion rows', () => {
	it("lists each task's own depends and the precedes that name it, sorted", () => {
		expect(expectedLinkRows(result)).toEqual([
			'Plan | top |  | 50% | behind schedule',
			'Delayed | top |  | 0% | on schedule',
			'Plan | top.x |  | 40% | on schedule',
			'Delayed | top.x |  | 40% | ahead of schedule',
			'Plan | top.y | top.x ]->[ | 100% | on schedule',
			'Delayed | top.y | top.x [->[ | 0% | unknown',
			'Plan | top.z | top.x ]->[, top.y ]->] | 0% | on schedule',
			'Delayed | top.z |  | 0% | on schedule',
		]);
	});

	it("marks a precedes on the other task's start as ]->[", () => {
		const r = structuredClone(result);
		const y = r.tasks[2]?.scenarios['plan'];
		if (y) y.precedes = [{ task: 'top.z', onEnd: false }];
		expect(expectedLinkRows(r)[6]).toBe('Plan | top.z | top.x ]->[, top.y ]->[ | 0% | on schedule');
	});

	it('agrees with the report', () => {
		expect(csvLinkRows(csv)[6]).toBe('Plan | top.z | top.x ]->[, top.y ]->] | 0% | on schedule');
		expect(linkRowDiffs(expectedLinkRows(result), csvLinkRows(csv))).toEqual([]);
	});

	it('reports a wrong calculated completion and a wrong gauge', () => {
		const r = structuredClone(result);
		const top = r.tasks[0]?.scenarios;
		if (!top) throw new Error('fixture');
		top.plan.expectedComplete = 51;
		top.delayed.gauge = 'ahead';
		expect(linkRowDiffs(expectedLinkRows(r), csvLinkRows(csv))).toEqual([
			'row 1: serializer Plan | top |  | 51% | behind schedule; ' +
				'report Plan | top |  | 50% | behind schedule',
			'row 2: serializer Delayed | top |  | 0% | ahead of schedule; ' +
				'report Delayed | top |  | 0% | on schedule',
		]);
	});

	it('compares no gauge and no calculated completion when the run is not ok', () => {
		const r = { ...structuredClone(result), ok: false };
		expect(expectedLinkRows(r).slice(0, 3)).toEqual([
			'Plan | top |  | * | *',
			'Delayed | top |  | * | *',
			'Plan | top.x |  | 40% | *',
		]);
	});

	it('reports a wrong end, a missing edge and a different completion', () => {
		const r = structuredClone(result);
		const y = r.tasks[2]?.scenarios;
		if (!y?.['plan'] || !y['delayed']) throw new Error('fixture');
		y['plan'].depends = [{ task: 'top.x', onEnd: false }];
		y['plan'].precedes = [];
		y['delayed'].complete = 1;
		expect(linkRowDiffs(expectedLinkRows(r), csvLinkRows(csv))).toEqual([
			'row 5: serializer Plan | top.y | top.x [->[ | 100% | on schedule; ' +
				'report Plan | top.y | top.x ]->[ | 100% | on schedule',
			'row 6: serializer Delayed | top.y | top.x [->[ | 1% | unknown; ' +
				'report Delayed | top.y | top.x [->[ | 0% | unknown',
			'row 7: serializer Plan | top.z | top.x ]->[ | 0% | on schedule; ' +
				'report Plan | top.z | top.x ]->[, top.y ]->] | 0% | on schedule',
		]);
	});

	it('skips precursors but still compares completion when the run is not ok', () => {
		const r = structuredClone(result);
		const y = r.tasks[2]?.scenarios;
		if (!y?.['plan'] || !y['delayed']) throw new Error('fixture');
		y['plan'].depends = [{ task: 'top.z', onEnd: false }];
		expect(linkRowDiffs(expectedLinkRows(r), csvLinkRows(csv), 10, false)).toEqual([]);
		y['delayed'].complete = 1;
		expect(linkRowDiffs(expectedLinkRows(r), csvLinkRows(csv), 10, false)).toEqual([
			'row 6: serializer Delayed | top.y | top.x [->[ | 1% | unknown; ' +
				'report Delayed | top.y | top.x [->[ | 0% | unknown',
		]);
		expect(linkRowDiffs(['a | b |  | * | *'], [], 10, false)).toHaveLength(1);
	});

	it('reads a report made without the precursors and gauge columns', () => {
		const short = parseCsv(
			[
				'"Scenario";"Id";"Start";"End";"Completion"',
				'"Plan";"top";"2026-01-05T08:00:00Z";"";"0%"',
				'"Delayed";"";"";"";"40%"',
				'',
			].join('\n'),
		);
		expect(csvLinkRows(short)).toEqual(['Plan | top |  | 0% | ', 'Delayed | top |  | 40% | ']);
		expect(csvRows(short)).toEqual(['Plan | top | 2026-01-05T08:00:00Z | ', 'Delayed | top |  | ']);
	});

	it('removes exactly the precursors and gauge column lines from cross-check.tji', () => {
		const template = readFileSync(
			new URL('../../engine/golden/cross-check.tji', import.meta.url),
			'utf8',
		);
		const cut = withoutScheduleColumns(template);
		expect(template.split('\n').length - cut.split('\n').length).toBe(2);
		expect(cut).not.toMatch(/^\s*(precursors \{|gauge)/m);
		expect(cut).toContain('  columns scenario, id, start, end,\n          complete\n');
		expect(() => withoutScheduleColumns(cut)).toThrow(/precursors and gauge column lines/);
	});

	it('reports missing rows and never matches a wildcard to a missing row', () => {
		expect(linkRowDiffs(['a | b |  | * | *'], [])).toEqual([
			'row 1: serializer a | b |  | * | *; report (none)',
		]);
		expect(linkRowDiffs([], ['a | b |  | 0% | unknown'])).toEqual([
			'row 1: serializer (none); report a | b |  | 0% | unknown',
		]);
	});
});
