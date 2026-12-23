// SPDX-License-Identifier: GPL-2.0-or-later
// The plan's custom fields in the details (custom-rows.ts): what shows and what is written.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../tjp/edit/apply';
import { setup, textsAfter } from '../tjp/edit/testing';
import { customEdit, customFields } from './custom-rows';

const PLAN = `project p "P" 2026-01-05 +10w {
  extend task {
    text Customer "Customer" { inherit }
    number Points "Story points"
    date Review "Review date"
    reference Issue "Issue"
    text Stage "Stage" { scenariospecific }
  }
  extend resource { text GitHub "GitHub" text Phone "Phone" }
}
macro m [Points 3]
resource ana "Ana"
task g "Build" {
  Customer "Acme"
  task a "API" {
    effort 3d
    Issue "https://example.org/1" { label "#1" }
    Review 2026-02-02
  }
  task b "Docs" { effort 1d \${m} }
}
`;
const read = () => setup(PLAN);
const of = (kind: 'task' | 'resource', id: string, shown = {}) =>
	customFields(read().index, kind, id, shown);

describe('customFields', () => {
	it('lists what the plan declares, with what is written or inherited', () => {
		expect(of('task', 'g.a').map((f) => [f.name, f.value, f.from?.name ?? null])).toEqual([
			['Customer', 'Acme', 'Build'],
			['Story points', '', null],
			['Review date', '2026-02-02', null],
			['Issue', 'https://example.org/1', null],
			['Stage', '', null],
		]);
		const issue = of('task', 'g.a').find((f) => f.attr === 'Issue');
		expect(issue?.summary).toBe('#1');
		expect(of('task', 'g.a').find((f) => f.attr === 'Stage')?.textOnly?.perScenario).toBe(true);
	});

	it('takes only what the group says before the task, as TaskJuggler does', () => {
		const { index } = setup(`project p "P" 2026-01-05 +10w {
  extend task { text Customer "Customer" { inherit } }
}
task g "G" {
  task a "A" { effort 1d }
  Customer "late"
  task b "B" { effort 1d }
}
`);
		const value = (id: string) => customFields(index, 'task', id)[0]?.value;
		expect([value('g'), value('g.a'), value('g.b')]).toEqual(['late', '', 'late']);
	});

	it("leaves out the app's own fields where they show already", () => {
		expect(of('task', 'g.a', { issue: true }).map((f) => f.attr)).not.toContain('Issue');
		expect(of('resource', 'ana', { login: true }).map((f) => f.attr)).toEqual(['Phone']);
		expect(of('resource', 'ana').map((f) => f.attr)).toEqual(['GitHub', 'Phone']);
	});

	it('is empty for a plan that declares none', () => {
		const s = setup('project p "P" 2026-01-05 +2w\ntask a "A" { effort 1d }\n');
		expect(customFields(s.index, 'task', 'a')).toEqual([]);
	});
});

describe('customEdit', () => {
	const after = (id: string, attr: string, typed: string) => {
		const s = read();
		const f = customFields(s.index, 'task', id).find((x) => x.attr === attr);
		const e = f && customEdit(f, typed);
		if (!e) return null;
		const r = applyIntent(s.snap, s.index, e.intent);
		return r.status === 'edit' ? textsAfter(s.snap, r)['plan.tjp'] : r.status;
	};

	it('writes each kind of value, and keeps the label of a link', () => {
		expect(after('g.a', 'Points', ' 5 ')).toContain('Points 5');
		expect(after('g.a', 'Customer', 'Bolt')).toContain('Customer "Bolt"');
		expect(after('g.a', 'Review', '2026-03-03')).toContain('Review 2026-03-03');
		expect(after('g.a', 'Issue', 'https://example.org/2')).toContain(
			'Issue "https://example.org/2" { label "#1" }',
		);
	});

	it('takes a value away, and does nothing for the value it has', () => {
		expect(after('g.a', 'Review', '')).not.toContain('Review 2026');
		expect(after('g.a', 'Review', '2026-02-02')).toBeNull();
		expect(after('g.a', 'Points', '')).toBeNull();
	});
});
