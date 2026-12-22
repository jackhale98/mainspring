// SPDX-License-Identifier: GPL-2.0-or-later
// The issues a commit can close (closes.ts).
import { describe, expect, it } from 'vitest';
import { setup } from '../tjp/edit/testing';
import { closable, closes, closingLines, withClosing } from './closes';
import type { ScheduleSummary } from './types';

const url = (n: number, repo = 'acme/app'): string => `https://github.com/${repo}/issues/${n}`;
const { index } = setup(`project p "P" 2026-01-05 +6m { extend task { reference Issue "Issue" } }
task a "A" { Issue "${url(1)}" }
task b "B" { Issue "${url(2)}" }
task c "C" { Issue "${url(2)}" }
task d "D" { Issue "${url(3, 'other/app')}" }
`);
const at = (complete: Record<string, string>): ScheduleSummary =>
	({
		tasks: new Map(
			['a', 'b', 'c', 'd'].map((id) => [
				id,
				{
					name: id.toUpperCase(),
					written: complete[id] ? { complete: `complete ${complete[id]}` } : {},
				},
			]),
		),
	}) as unknown as ScheduleSummary;
const offered = (before: ScheduleSummary | null, after: ScheduleSummary): number[] =>
	closable(before, after, index, 'Acme/app').map((c) => c.number);

describe('the issues a commit can close', () => {
	it('are those whose task it takes to 100 %, in this repository', () => {
		expect(closable(at({}), at({ a: '100', d: '100' }), index, 'acme/app')).toEqual([
			{ number: 1, task: 'A' },
		]);
		expect(offered(at({}), at({ a: '95' }))).toEqual([]);
		expect(offered(at({ a: '100' }), at({ a: '100' }))).toEqual([]);
		expect(offered(null, at({ a: '100' }))).toEqual([]);
	});

	it('count a group as done when all its tasks are', () => {
		const g = setup(`project p "P" 2026-01-05 +6m { extend task { reference Issue "Issue" } }
task g "G" { Issue "${url(5)}" task a "A" { } task b "B" { } }
`).index;
		const sum = (a: string, b: string): ScheduleSummary =>
			({
				tasks: new Map([
					['g', { name: 'G', parent: null, written: {} }],
					['g.a', { name: 'A', parent: 'g', written: { complete: `complete ${a}` } }],
					['g.b', { name: 'B', parent: 'g', written: { complete: `complete ${b}` } }],
				]),
			}) as unknown as ScheduleSummary;
		expect(closable(sum('0', '0'), sum('100', '50'), g, 'acme/app')).toEqual([]);
		expect(closable(sum('100', '50'), sum('100', '100'), g, 'acme/app')).toHaveLength(1);
	});

	it('wait until every task of the issue is done', () => {
		expect(offered(at({}), at({ b: '100' }))).toEqual([]);
		expect(offered(at({}), at({ c: '100' }))).toEqual([]);
		expect(offered(at({ b: '100' }), at({ b: '100', c: '100' }))).toEqual([2]);
	});
});

describe('the line in the message', () => {
	it('goes under what is there, and comes off alone', () => {
		const one = withClosing('Finish A\n\n- A is done', 1, true);
		expect(one).toBe('Finish A\n\n- A is done\n\nCloses #1');
		const two = withClosing(one, 12, true);
		expect(two).toBe(`${one}\nCloses #12`);
		expect(withClosing(two, 1, true)).toBe(two);
		expect(closes(two, 1)).toBe(true);
		expect(withClosing(two, 1, false)).toBe('Finish A\n\n- A is done\n\nCloses #12');
		expect(withClosing(one, 1, false)).toBe('Finish A\n\n- A is done');
		expect(closes('Closes #12', 1)).toBe(false);
		expect(closingLines(two)).toBe('Closes #1\nCloses #12');
		expect(closingLines('Finish A')).toBe('');
	});

	it('knows the words however they were typed, and takes only them out', () => {
		for (const said of ['Fixes #1', 'closes #1', 'Done. Resolved: #1.', 'x\n\nFIX #1']) {
			expect(closes(said, 1), said).toBe(true);
			expect(withClosing(said, 1, true)).toBe(said);
		}
		for (const not of ['See #1', 'prefix #1', 'Fixes #11']) expect(closes(not, 1), not).toBe(false);
		expect(withClosing('Done. Closes #1, at last', 1, false)).toBe('Done. #1, at last');
	});
});
