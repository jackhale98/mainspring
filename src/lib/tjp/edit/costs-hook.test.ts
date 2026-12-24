// SPDX-License-Identifier: GPL-2.0-or-later
// A plan with costs before costs.ts is loaded: no file here may import it.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import { COSTS, hasCostText } from './costs-hook';
import { setup } from './testing';
import type { EditIntent } from './types';

const HEAD = 'project p "P" 2026-01-05 +6m\naccount dev "Dev"\naccount rev "Rev"\n';
const PLAN = `${HEAD}task p "P" {
  chargeset dev
  task c "C" { duration 1d }
  task d "D" { duration 1d }
}
task q "Q" { chargeset rev task r "R" { duration 1d } }
`;
const has = (plan: string): boolean => hasCostText(setup(plan).index);
const run = (plan: string, intent: EditIntent) => {
	const s = setup(plan);
	return applyIntent(s.snap, s.index, intent);
};
const move = (task: string, parent: string | null, index = 0): EditIntent => ({
	type: 'moveTask',
	task,
	parent,
	index,
});

describe('hasCostText', () => {
	it('is about the text, not about whether costs are on', () => {
		expect(has(PLAN)).toBe(true);
		expect(has(`${PLAN}balance dev rev\n`)).toBe(true);
		expect(has(`${HEAD}task a "A" { charge 5 onstart }\n`)).toBe(true);
		expect(has(`${HEAD}task a "A" { slow:chargeset dev }\n`)).toBe(true);
		expect(has(`${HEAD}macro m [ chargeset dev ]\ntask a "A" { ${'$'}{m} }\n`)).toBe(true);
	});
	it('is false without any', () => {
		expect(has(`${HEAD}task a "A" { duration 1d note "chargeset" }\n`)).toBe(false);
		expect(has(`${HEAD}macro m [ priority 700 ]\ntask a "A" { ${'$'}{m} }\n`)).toBe(false);
	});
});

describe('before costs.ts is loaded', () => {
	const loading = { status: 'refused', reason: 'costs-loading' };
	it('has nothing to ask', () => expect(COSTS).toEqual({}));
	it('refuses a move to another group and a new top-level task', () => {
		for (const intent of [move('p.c', null), move('p.c', 'q'), move('q', 'p')])
			expect(run(PLAN, intent)).toMatchObject(loading);
		expect(run(PLAN, { type: 'addTask', parent: null, index: 0, name: 'N' })).toMatchObject(
			loading,
		);
	});
	it('lets through what needs no account', () => {
		expect(run(PLAN, move('p.c', 'p', 1))).toMatchObject({ status: 'edit' });
		expect(run(PLAN, move('q', null))).toMatchObject({ status: 'edit' });
		expect(run(PLAN, { type: 'addTask', parent: 'q', index: 0, name: 'N' })).toMatchObject({
			status: 'edit',
		});
		const none = PLAN.replaceAll(/chargeset \w+/g, '');
		expect(run(none, move('p.c', 'q'))).toMatchObject({ status: 'edit' });
	});
});
