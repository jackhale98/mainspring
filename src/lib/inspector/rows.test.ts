// SPDX-License-Identifier: GPL-2.0-or-later
// The rows of the short task details (rows.ts): every setting is a row or an offer, and says what
// the plan says in a few words.
import { describe, expect, it } from 'vitest';
import { fixtureFrom } from '../gantt/intents-testing';
import { at, plan } from '../schedule/testing';
import { MAIN_ROWS, OTHER_ROWS, taskRows, type RowKey } from './rows';
import { taskDetails } from './task';

const PLAN = `project p "P" 2026-01-05 +8w
macro len [ 3d ]
flags urgent
resource r "Rae"
task a "A" {
  priority 700
  task b "B" {
    effort 5d
    allocate r
    complete 40
    responsible r
    flags urgent
    start 2026-01-05
    note "Two
      lines"
  }
  task c "C" { duration \${len} }
  task m "M" { milestone }
}
task z "Z"
`;
const f = fixtureFrom(
	{ 'plan.tjp': PLAN },
	'plan.tjp',
	plan([['a.b', { start: at(0, 9), end: at(2, 17) }]]),
);

function rows(
	id: string,
	more: { waitsFor?: string[]; dates?: { start: string; end: string }; issue?: number | null } = {},
) {
	const d = taskDetails({ index: f.index, result: f.result, analysis: null, ws: f.snap }, id);
	if (!d) throw new Error(id);
	const r = taskRows({
		d,
		waitsFor: more.waitsFor ?? [],
		followedBy: [],
		dates: more.dates ?? null,
		nameOf: (x) => f.index.resources.get(x)?.name ?? x,
		...(more.issue === undefined ? {} : { issue: more.issue }),
	});
	const all = [...r.main, ...r.other];
	return {
		all,
		value: (k: RowKey) => all.find((x) => x.key === k)?.value,
		set: r.other.filter((x) => !x.unset).map((x) => x.key),
	};
}

describe('taskRows', () => {
	it('has every setting once, the main ones first, each with a label and a value', () => {
		const { all } = rows('z', { issue: null });
		expect(all.map((r) => r.key)).toEqual([...MAIN_ROWS, ...OTHER_ROWS]);
		for (const r of all)
			expect([r.key, r.label !== '', r.value !== '']).toEqual([r.key, true, true]);
		expect(all.every((r) => r.unset)).toBe(true);
	});

	it('has the issue only where issues have a place', () => {
		expect(rows('z').value('issue')).toBeUndefined();
		expect(rows('z', { issue: 12 }).value('issue')).toBe('#12');
	});

	it('says what the plan sets, also from a parent', () => {
		const b = rows('a.b', { waitsFor: ['X', 'Y'], dates: { start: 'Jan 5', end: 'Jan 7' } });
		expect(b.value('size')).toBe('Effort 5d');
		expect(b.value('people')).toBe('Rae');
		expect(b.value('schedule')).toBe('Jan 5 – Jan 7');
		expect(b.value('complete')).toBe('40 %');
		expect(b.value('waitsFor')).toBe('X, Y');
		expect(b.value('start')).toMatch(/2026/);
		expect(b.value('start')).not.toBe('2026-01-05');
		expect(b.value('priority')).toBe('700');
		expect(b.value('responsible')).toBe('Rae');
		expect(b.value('note')).toBe('Two lines');
		expect(b.set).toEqual(['start', 'priority', 'responsible', 'flags', 'note']);
	});

	it('names what cannot have a size, and what only the text can change', () => {
		expect(rows('a').value('size')).toBe('From its subtasks');
		expect(rows('a').value('complete')).toBe('From its subtasks');
		expect(rows('a.m').value('size')).toBe('Milestone');
		expect(rows('a.m').set).toContain('milestone');
		expect(rows('a.c').value('size')).toBe('Written in the text');
	});
});
