// SPDX-License-Identifier: GPL-2.0-or-later
// Booking sites in the symbol index (phase-5.md 5.4): who, what, which scenario, the days as instants,
// and what cannot be read.
import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex } from './index';
import type { BookingSite } from './types';

const utc = (s: string): number => Date.parse(`${s}Z`) / 1000;
const HEAD = [
	'project p "P" 2026-01-05 +3m {',
	'  timezone "UTC"',
	'  scenario plan "Plan" { scenario actual "Actual" }',
	'}',
	'resource team "Team" {',
	'  resource ana "Ana"',
	'}',
	'',
].join('\n');

function sites(files: Record<string, string> | string): {
	list: readonly BookingSite[];
	text: (r: { file: string; from: number; to: number }) => string;
} {
	const all = typeof files === 'string' ? { 'plan.tjp': files } : files;
	const snap = createWorkspace({ entry: 'plan.tjp', files: all }).snapshot();
	const list = buildIndex(snap, undefined, { cache: null }).bookings;
	return {
		list,
		text: (r) => snap.files.get(r.file)?.text.sliceString(r.from, r.to) ?? '',
	};
}
const one = (body: string): BookingSite & { days: string[] } => {
	const { list, text } = sites(`${HEAD}task g "G" {\n  task a "A" {\n    ${body}\n  }\n}\n`);
	expect(list).toHaveLength(1);
	const b = list[0] as BookingSite;
	return { ...b, days: (b.intervals ?? []).map((iv) => text(iv.at)) };
};

describe('bookings in the index', () => {
	it('reads one in a task: person, scenario, days, sloppy and overtime', () => {
		const b = one('actual:booking ana 2026-01-05 - 2026-01-07, 2026-01-08 +2d { sloppy 2 }');
		expect(b).toMatchObject({
			task: 'g.a',
			resource: 'ana',
			owner: 'task',
			scenario: 'actual',
			sloppy: 2,
			overtime: 0,
			textOnly: null,
		});
		expect(b.days).toEqual(['2026-01-05 - 2026-01-07', '2026-01-08 +2d']);
		expect(b.intervals?.map((iv) => [iv.start, iv.end])).toEqual([
			[utc('2026-01-05T00:00'), utc('2026-01-07T00:00')],
			[utc('2026-01-08T00:00'), utc('2026-01-10T00:00')],
		]);
	});

	it('reads a single day, times and no body; the last of an option counts', () => {
		const day = one('booking ana 2026-01-05');
		expect(day.intervals?.[0]).toMatchObject({
			start: utc('2026-01-05T00:00'),
			end: utc('2026-01-06T00:00'),
		});
		expect(day).toMatchObject({ sloppy: 0, overtime: 0, scenario: null });
		const times = one('booking ana 2026-01-05-09:00 +4h { sloppy 1 overtime 1 sloppy 2 }');
		expect(times).toMatchObject({ sloppy: 2, overtime: 1 });
		expect(times.intervals?.[0]?.end).toBe(utc('2026-01-05T13:00'));
	});

	it('reads one in a person, naming a task declared later, with a task prefix in force', () => {
		const { list } = sites({
			'plan.tjp': `${HEAD}include "who.tji" { taskprefix g }\ntask g "G" { task a "A" }\n`,
			'who.tji': 'supplement resource ana { booking a 2026-01-05 { sloppy 2 } }\n',
		});
		expect(list).toMatchObject([{ task: 'g.a', resource: 'ana', owner: 'resource' }]);
	});

	it('names no one for an id the plan does not have', () => {
		expect(one('booking bob 2026-01-05').resource).toBeNull();
	});

	it('says what a macro hides, and reads the rest', () => {
		const who = one('booking ${who} 2026-01-05 { sloppy 2 }');
		expect(who).toMatchObject({ resource: null, textOnly: { reason: 'macro-call' } });
		expect(who.intervals).toHaveLength(1);
		const days = one('booking ana ${days} { sloppy ${n} }');
		expect(days).toMatchObject({ resource: 'ana', intervals: null, sloppy: null });
		expect(days.textOnly?.reason).toBe('macro-call');
	});

	it('has no instants for days it cannot resolve', () => {
		expect(one('booking ana 2026-01-05-09:07 +1h').intervals).toBeNull();
		expect(one('booking ana 2026-01-07 - 2026-01-05').intervals).toBeNull();
	});
});
