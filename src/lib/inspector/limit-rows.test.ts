// SPDX-License-Identifier: GPL-2.0-or-later
// Limits in the details (limit-rows.ts): what a task and a person show, and the edits.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../tjp/edit/apply';
import { setup, textsAfter } from '../tjp/edit/testing';
import { limitEdit, limitFacts, type Amount } from './limit-rows';

const PLAN = `project p "P" 2026-01-05 +10w
resource team "Team" {
  limits { weeklymax 30h }
  resource ana "Ana"
  resource bo "Bo" { limits { dailymax 4h dailymin 2h monthlymax 80h { period 2026-01-05 +1m } } }
}
task g "Build" {
  limits { dailymax 6h }
  task a "API" { effort 3d }
}
`;
const read = (text = PLAN) => {
	const s = setup(text);
	return { s, ws: s.snap, index: s.index };
};
const values = (f: ReturnType<typeof limitFacts>) => f?.items.map((i) => `${i.limit}=${i.value}`);

describe('limitFacts', () => {
	it('shows a group its own and says it holds for each member', () => {
		const f = limitFacts(read(), 'resource', 'team');
		expect(f?.group).toBe(true);
		expect(f?.from).toBeNull();
		expect(f?.summary).toBe('30h per week');
		expect(values(f)).toEqual(['dailymax=', 'weeklymax=30h', 'monthlymax=']);
	});

	it('says where a person takes them from', () => {
		const f = limitFacts(read(), 'resource', 'ana');
		expect(f?.from).toBe('Team');
		expect(f?.summary).toBe('30h per week, from Team');
		const top = limitFacts(
			read('project p "P" 2026-01-05 +2w\nlimits { dailymax 5h }\nresource cy "Cy"\n'),
			'resource',
			'cy',
		);
		expect(top?.from).toBe('the project');
	});

	it('shows minimums and limits with conditions, and offers neither', () => {
		const f = limitFacts(read(), 'resource', 'bo');
		expect(f?.fixed.map((x) => x.text)).toEqual([
			'At least 2h per day, not enforced',
			'80h per month, with conditions',
		]);
		expect(f?.items.map((i) => i.locked)).toEqual([false, false, true]);
	});

	it('has a total for a task, and the limits of its groups beside it', () => {
		const f = limitFacts(read(), 'task', 'g.a');
		expect(values(f)).toEqual(['dailymax=', 'weeklymax=', 'monthlymax=', 'maximum=']);
		expect(f?.above).toEqual(['Build: 6h per day']);
		expect(f?.summary).toBe('Build: 6h per day');
		expect(limitFacts(read(), 'task', 'g')?.summary).toBe('6h per day');
	});

	it('says nothing of a task without any, and reads none that a macro writes', () => {
		const plain = read('project p "P" 2026-01-05 +2w\ntask a "A" { effort 1d }\n');
		expect(limitFacts(plain, 'task', 'a')?.summary).toBe('');
		const macro = read(
			'project p "P" 2026-01-05 +2w\nmacro m [dailymax 1h]\nresource x "X" { limits { ${m} } }\n',
		);
		expect(limitFacts(macro, 'resource', 'x')?.textOnly).not.toBeNull();
		expect(limitFacts(plain, 'task', 'gone')).toBeNull();
	});
});

describe('limitEdit', () => {
	const after = (of: 'task' | 'resource', id: string, limit: Amount, typed: string) => {
		const r = read();
		const facts = limitFacts(r, of, id);
		const e = facts && limitEdit(facts, limit, typed);
		if (!e) return null;
		const plan = applyIntent(r.ws, r.index, e.intent);
		return plan.status === 'edit' ? textsAfter(r.ws, plan)['plan.tjp'] : plan.status;
	};

	it('reads a bare number as hours', () => {
		expect(after('task', 'g.a', 'maximum', ' 40 ')).toContain('limits { maximum 40h }');
	});

	it('keeps what the group gives when a person gets their first own limit', () => {
		const text = after('resource', 'ana', 'dailymax', '6h') as string;
		expect(text).toMatch(/resource ana "Ana" \{\s+limits \{\s+weeklymax 30h\s+dailymax 6h/);
	});

	it('takes a limit away for an empty field, and does nothing for the value it has', () => {
		expect(after('task', 'g', 'dailymax', '')).not.toContain('dailymax 6h');
		expect(after('task', 'g', 'dailymax', '6')).toBeNull();
		expect(after('task', 'g.a', 'weeklymax', '')).toBeNull();
	});
});
