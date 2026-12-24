// SPDX-License-Identifier: GPL-2.0-or-later
// The bookings file follows the ids of a frozen plan (ADR-0029, "Done when" 8 of release 10).
import './file-move';
import { describe, expect, it } from 'vitest';
import './freeze';
import { planOf, type Plan } from './freeze-testing';
import type { EditIntent } from './types';

const FROZEN = `supplement resource team {
}
supplement resource ann {
  booking g.a 2026-01-05-09:00-+0000 + 8.0h { overtime 2 }
  booking g.ab 2026-01-06-09:00-+0000 + 8.0h,
          2026-01-07-09:00-+0000 + 8.0h { overtime 2 }
  booking g.a 2026-01-08-09:00-+0000 + 8.0h { overtime 2 }
}
supplement resource bob {
  booking g.a 2026-01-05-09:00-+0000 + 8.0h { overtime 2 }
}
supplement task g.a {
  start 2026-01-05-00:00-+0000
}
`;
const PEOPLE = `project p "P" 2026-01-05 +2m { now 2026-01-10 trackingscenario plan }
resource team "Team" {
  resource ann "Ann"
  resource bob "Bob"
}
`;
const TASKS = `task g "G" {
  task a "A" { length 9d allocate ann, bob }
  task ab "AB" { effort 5d allocate ann, bob }
}
task h "H" {
  task c "C" { depends g.a effort 1d allocate bob }
}
`;
const HAND = 'supplement resource bob { booking g.ab 2026-01-09-09:00 +4h }\n';
const INCLUDE = 'include "plan-bookings.tji"\n';
const plan = (more = ''): Plan =>
	planOf({
		'plan.tjp': PEOPLE + TASKS + more + INCLUDE,
		'plan-bookings.tji': FROZEN,
	});
function after(p: Plan, i: EditIntent): Record<string, string> {
	const r = p.apply(i);
	if (r.status !== 'edit') throw new Error(JSON.stringify(r));
	// Every line of the file still names a task and a person of the plan, read before it.
	const index = p.index();
	expect(index.bookings.filter((b) => b.task === null || b.resource === null)).toEqual([]);
	expect(index.references.filter((x) => x.target === null)).toEqual([]);
	return p.workspace.texts();
}

describe('ids in the bookings file', () => {
	it('follow a task to another group, and only its own', () => {
		const now = after(plan(), { type: 'moveTask', task: 'g.a', parent: 'h', index: 1 });
		expect(now['plan-bookings.tji']).toBe(FROZEN.replace(/\bg\.a\b/g, 'h.a'));
		const top = after(plan(), { type: 'moveTask', task: 'g.a', parent: null, index: 1 });
		expect(top['plan-bookings.tji']).toBe(FROZEN.replace(/\bg\.a\b/g, 'a'));
	});

	it('follow a group with all of its tasks, also where a person’s own body has work', () => {
		const now = after(plan(HAND), { type: 'moveTask', task: 'g', parent: 'h', index: 0 });
		expect(now['plan-bookings.tji']).toBe(FROZEN.replace(/\bg\./g, 'h.g.'));
		expect(now['plan.tjp']).toContain('bob { booking h.g.ab 2026-01-09-09:00 +4h }');
	});

	it('leave with a deleted task', () => {
		const now = after(plan(), { type: 'deleteTask', task: 'g.a' });
		expect(now['plan-bookings.tji']).toBe(`supplement resource team {
}
supplement resource ann {
  booking g.ab 2026-01-06-09:00-+0000 + 8.0h,
          2026-01-07-09:00-+0000 + 8.0h { overtime 2 }
}
supplement resource bob {
}
`);
		const both = after(plan(HAND), { type: 'deleteTask', task: 'g' });
		expect(both['plan-bookings.tji']).not.toContain('booking');
		expect(both['plan.tjp']).toContain('supplement resource bob { }');
	});

	it('leave with a deleted person', () => {
		const now = after(plan(), { type: 'deleteResource', resource: 'ann' });
		expect(now['plan-bookings.tji']).toBe(
			FROZEN.replace(/supplement resource ann \{[^}]*(\}[^}]*){3}\n\}\n/, ''),
		);
	});

	it('stay when a task is renamed or a person moves', () => {
		const p = plan();
		after(p, { type: 'renameTask', task: 'g.a', name: 'Other' });
		after(p, { type: 'moveResource', resource: 'ann', parent: null, index: 0 });
		expect(p.workspace.texts()['plan-bookings.tji']).toBe(FROZEN);
	});

	it('hold for a task and a person in a file of their own', () => {
		for (const [kind, id] of [
			['task', 'g.a'],
			['task', 'g'],
			['resource', 'ann'],
			['resource', 'team'],
		] as const) {
			const p = plan();
			p.workspace.addFile('part.tji', '');
			const now = after(p, { type: 'moveToFile', kind, id, file: 'part.tji' });
			expect(now['plan-bookings.tji']).toBe(FROZEN);
		}
	});

	it('a new last file or task goes above the include, so its work can be recorded', () => {
		const p = plan();
		p.workspace.addFile('more.tji', 'task z "Z"\n');
		expect(after(p, { type: 'addInclude', file: 'more.tji', kind: 'tasks' })['plan.tjp']).toBe(
			`${PEOPLE}${TASKS}\ninclude "more.tji"\n${INCLUDE}`,
		);
		const moved = after(p, { type: 'moveToFile', kind: 'task', id: 'h', file: 'more.tji' });
		expect(moved['more.tji']).toContain('task h "H"');
		after(p, { type: 'moveToFile', kind: 'task', id: 'g', file: 'more.tji' });
		const q = plan();
		after(q, { type: 'addTask', parent: null, index: 2, name: 'Z' });
		expect(q.workspace.texts()['plan.tjp']?.endsWith(INCLUDE)).toBe(true);
	});
});
