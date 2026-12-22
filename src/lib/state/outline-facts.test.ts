// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { buildIndex } from '../tjp/index';
import { inline } from '../tjp/index/testing';
import { rowFacts } from './outline-facts';

const DAY = 1440;
const index = buildIndex(
	inline({
		'plan.tjp': `project p "P" 2026-03-02 +90d
task a "A" { effort 5d }
task b "B" { length 2w }
task c "C"
`,
	}).snapshot(),
);

type Times = Record<string, [start: number, end: number, complete?: number] | null>;
/** A result with only what the facts read. */
function result(start: string, timezone: string | null, times: Times): ScheduleResult {
	return {
		project: { start, timezone, scenarios: [{ id: 'plan', parent: null, active: true }] },
		tasks: Object.entries(times).map(([id, t]) => ({
			id,
			scenarios: {
				plan: t
					? { scheduled: true, start: t[0], end: t[1], complete: t[2] ?? null }
					: { scheduled: false, start: null, end: null, complete: null },
			},
		})),
	} as unknown as ScheduleResult;
}

// Intl may put thin spaces around the dash.
const plain = (s: string | null): string | null => s?.replace(/[\u2009\u202f\u00a0]/g, ' ') ?? null;

describe('rowFacts', () => {
	it('says when a task runs, its size and its progress, to the last day worked', () => {
		const of = rowFacts(
			result('2026-03-02T00:00:00Z', null, { a: [0, 5 * DAY, 40], b: [DAY, 2 * DAY] }),
			index,
			'en-US',
		);
		expect(plain(of('a').dates)).toBe('Mar 2 – 6');
		expect(of('a')).toMatchObject({ size: '5d effort', complete: 40 });
		// One day is one date; progress the plan does not set is not a zero.
		expect(of('b')).toMatchObject({ dates: 'Mar 3', complete: null });
	});

	it('has the size and no dates before a schedule, and for a task it left out', () => {
		expect(rowFacts(null, index, 'en-US')('a')).toEqual({
			dates: null,
			size: '5d effort',
			complete: null,
		});
		const of = rowFacts(result('2026-03-02T00:00:00Z', null, { a: null }), index, 'en-US');
		expect(of('a').dates).toBeNull();
		expect(of('c')).toEqual({ dates: null, size: null, complete: null });
	});

	it("reads days in the project's zone", () => {
		// 23:30 UTC on March 1 is already March 2 in Berlin.
		const r = (zone: string | null) => result('2026-03-01T23:30:00Z', zone, { a: [0, 60] });
		expect(rowFacts(r('Europe/Berlin'), index, 'en-US')('a').dates).toBe('Mar 2');
		expect(plain(rowFacts(r(null), index, 'en-US')('a').dates)).toBe('Mar 1 – 2');
	});

	it('writes the year only when the plan crosses one', () => {
		const of = rowFacts(
			result('2026-12-28T00:00:00Z', null, { a: [0, DAY], b: [0, 10 * DAY] }),
			index,
			'en-US',
		);
		expect(of('a').dates).toBe('Dec 28, 2026');
		expect(plain(of('b').dates)).toBe('Dec 28, 2026 – Jan 6, 2027');
	});
});
