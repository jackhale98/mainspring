// SPDX-License-Identifier: GPL-2.0-or-later
// What addTask and moveTask write for costs (ADR-0030). task-tree.semantics.test.ts has the same moves without
// costs-move.ts, which are then refused.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import './costs';
import { taskCosts } from './costs-read';
import { setup, textsAfter } from './testing';
import type { EditIntent, TaskId } from './types';

const run = (plan: string, intent: EditIntent) => {
	const s = setup(plan);
	return applyIntent(s.snap, s.index, intent);
};
const after = (plan: string, intent: EditIntent): string => {
	const s = setup(plan);
	return textsAfter(s.snap, applyIntent(s.snap, s.index, intent))['plan.tjp'] ?? '';
};
const move = (task: TaskId, parent: TaskId | null, index = 0): EditIntent => ({
	type: 'moveTask',
	task,
	parent,
	index,
});
const HEAD = `project p "P" 2026-01-05 +6m

account cost "Cost" {
  account labor "Labor"
  account other "Other"
}
account revenue "Revenue"
balance cost revenue
`;
const PLAN = `${HEAD}
task a "A" {
  chargeset labor
  task x "X" {
    length 1d
    charge 5 onstart
  }
  task y "Y" { length 1d }
}
task b "B" {
  chargeset other
  task z "Z" { length 1d }
}
task c "C" {
  task w "W" { length 1d }
}
`;

describe('addTask while costs are on', () => {
	const add = (parent: TaskId | null): EditIntent => ({
		type: 'addTask',
		parent,
		index: 0,
		name: 'New',
		attrs: [['length', '2d']],
	});
	it('gives a task at the top level the first cost account', () => {
		expect(after(PLAN, add(null))).toContain(
			'task new "New" {\n  chargeset labor\n  length 2d\n}\ntask a "A"',
		);
		expect(after(PLAN, add('a'))).toContain('  task new "New" {\n    length 2d\n  }');
	});
	it('does nothing while they are off', () => {
		const off = PLAN.replace('balance cost revenue\n', '');
		expect(after(off, add(null))).toContain('task new "New" {\n  length 2d\n}');
	});
});

describe('moveTask', () => {
	it('takes the account along', () => {
		expect(after(PLAN, move('a.x', null, 3))).toContain(
			'\ntask x "X" {\n  chargeset labor\n  length 1d\n  charge 5 onstart\n}\n',
		);
		expect(after(PLAN, move('a.x', 'b', 0))).toContain(
			'  task x "X" {\n    purge chargeset\n    chargeset labor\n    length 1d\n    charge 5 onstart\n  }\n  task z',
		);
		expect(after(PLAN, move('a.y', 'c', 1))).toContain('task y "Y" { chargeset labor length 1d }');
	});
	it('takes a divided account along as it is', () => {
		const split = PLAN.replace('chargeset labor\n', 'chargeset labor 30%, other 70%\n');
		expect(after(split, move('a.x', null, 3))).toContain(
			'chargeset labor 30%, other 70%\n  length',
		);
	});
	it('takes an account of its own out where the group sets the same', () => {
		const out = after(PLAN, move('a.y', null, 0));
		expect(out).toContain('task y "Y" { chargeset labor length 1d }\ntask a "A"');
		expect(after(out, move('y', 'a', 1))).toBe(PLAN.replace('\n\ntask a', '\ntask a'));
	});
	it('keeps another one with purge chargeset', () => {
		expect(after(PLAN, move('b', 'a', 2))).toContain(
			'  task b "B" {\n    purge chargeset\n    chargeset other\n    task z',
		);
	});
	it('gives a task without one that of its group, but not those inside with their own', () => {
		expect(after(PLAN, move('c', 'a', 0))).toContain('  task c "C" {\n    task w');
		const own = PLAN.replace('"W" { length', '"W" { chargeset other length');
		expect(after(own, move('c', 'a', 0))).toContain(
			'task w "W" { purge chargeset chargeset other length 1d }',
		);
		expect(after(PLAN, move('c.w', null, 0))).toContain('task w "W" { chargeset labor length 1d }');
	});
	it('keeps comments, references and the selected header', () => {
		const plan = PLAN.replace(
			'  task y "Y" { length 1d }',
			'  # why\n  task y "Y" { depends !x } # end',
		);
		const r = run(plan, move('a.y', null, 3));
		if (r.status !== 'edit') throw new Error(JSON.stringify(r));
		const text = textsAfter(setup(plan).snap, r)['plan.tjp'] ?? '';
		expect(text).toContain('# why\ntask y "Y" { chargeset labor depends a.x } # end\n');
		const at = r.edit.select;
		expect(at && text.slice(at.from, at.to)).toBe('task y "Y"');
	});
	it('refuses a place above the account', () => {
		const plan = `${PLAN}account late "L"\n`
			.replace(HEAD, `${HEAD}task top "Top" { length 1d }\n`)
			.replace('balance cost revenue\n', '')
			.replace('task top', 'task first "F" { length 1d }\ntask top');
		const early = plan.replace('account cost', 'task early "E" { length 1d }\n\naccount cost');
		expect(run(early, move('a.x', null, 0))).toMatchObject({ reason: 'unfixable-reference' });
	});
	it('refuses what it cannot see', () => {
		const macro = PLAN.replace('  chargeset labor\n', '  chargeset labor\n  ${m}\n').replace(
			HEAD,
			`${HEAD}macro m [ purge chargeset chargeset other ]\n`,
		);
		expect(run(macro, move('a.x', null, 0))).toMatchObject({ status: 'refused' });
	});
});

describe('moveToFile while costs are on', () => {
	it('leaves the task in its group, with the account of the group', () => {
		const files = { 'plan.tjp': `${PLAN}include "more.tji"\n`, 'more.tji': '' };
		const s = setup(files);
		const go = (id: TaskId, file: string) =>
			applyIntent(s.snap, s.index, { type: 'moveToFile', kind: 'task', id, file });
		const out = textsAfter(s.snap, go('a.x', 'more.tji'));
		expect(out['more.tji']).toContain('charge 5 onstart');
		const { snap, index } = setup(out);
		expect(taskCosts(snap, index, 'a.x')).toMatchObject({
			account: { ids: ['labor'] },
			charge: { amount: '5' },
		});
		const whole = setup(textsAfter(s.snap, go('a', 'more.tji')));
		expect(taskCosts(whole.snap, whole.index, 'a.x')?.account).toMatchObject({ ids: ['labor'] });
	});
});
