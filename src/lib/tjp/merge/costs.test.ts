// SPDX-License-Identifier: GPL-2.0-or-later
// Two people edit the costs of one plan (ADR-0030): what both set to the same is kept once, and two values for
// one thing are a conflict, in which either side is a valid answer. TaskJuggler would add two charges up,
// and refuse two accounts of one kind.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../edit/apply';
import '../edit/costs';
import { costsState, taskCosts } from '../edit/costs-read';
import { setup, textsAfter } from '../edit/testing';
import type { EditIntent } from '../edit/types';
import { mergeAll, resolveEach } from './testing';

const E = 'plan.tjp';
const PLAN = `project p "P" 2026-01-05 +6m {
  timezone "UTC"
}

resource ann "Ann"

task a "A" {
  task y "Y" {
    length 1d
  }
  task m "M" {
    milestone
  }
}
task b "B" {
  length 2d
}
`;
const go = (text: string, ...intents: EditIntent[]): string =>
	intents.reduce((t, intent) => {
		const { snap, index } = setup(t);
		return textsAfter(snap, applyIntent(snap, index, intent))[E] ?? '';
	}, text);
const merge = (base: string, ours: string, theirs: string) =>
	mergeAll(E, { [E]: base }, { [E]: ours }, { [E]: theirs });
/** A conflict, in which each answer gives that side's text. */
function conflicts(base: string, one: EditIntent, two: EditIntent): void {
	const [ours, theirs] = [go(base, one), go(base, two)];
	const m = merge(base, ours, theirs);
	expect(m.conflicts.length).toBeGreaterThan(0);
	expect(resolveEach(m, 'ours').get(E)).toBe(ours);
	expect(resolveEach(m, 'theirs').get(E)).toBe(theirs);
}

const on = (rate: string, currency = 'USD'): EditIntent => ({ type: 'setUpCosts', rate, currency });
const cost = (task: string, amount: string): EditIntent => ({
	type: 'setFixedCost',
	task,
	cost: { amount, when: 'onstart' },
});
const pay = (amount: string): EditIntent => ({ type: 'setPayment', task: 'a.m', amount });
const account = (task: string, id: string | null): EditIntent => ({
	type: 'setTaskAccount',
	task,
	account: id,
});
const ON = go(PLAN, on('400'), { type: 'addAccount', name: 'Third', parent: 'cost' });

describe('costs in a merge', () => {
	it('turned on twice is on once', () => {
		const ours = go(PLAN, on('400'));
		expect(merge(PLAN, ours, ours)).toMatchObject({ conflicts: [] });
		expect(merge(PLAN, ours, ours).files.get(E)).toBe(ours);
		const m = merge(PLAN, ours, go(PLAN, on('500', 'EUR')));
		expect(m.conflicts.map((c) => 'attr' in c.subject && c.subject.attr)).toEqual([
			'currency',
			'rate',
		]);
		conflicts(PLAN, on('400'), on('500', 'EUR'));
	});
	it('two fixed costs, payments or accounts of one task are a conflict', () => {
		conflicts(ON, cost('a.y', '5'), cost('a.y', '7'));
		conflicts(go(ON, cost('a.y', '5')), cost('a.y', '6'), cost('a.y', '7'));
		conflicts(ON, pay('5'), pay('6'));
		conflicts(ON, account('a.y', 'other'), account('a.y', 'third'));
		conflicts(ON, account('a', 'other'), account('a', 'third'));
	});
	it('so is a payment beside a fixed cost, which the revenue account would make another payment', () => {
		conflicts(ON, pay('5'), cost('a.m', '6'));
		// An account of the same kind and another amount: both hold.
		const paid = go(ON, cost('a.y', '5'));
		const kept = merge(paid, go(paid, account('a.y', 'other')), go(paid, cost('a.y', '6')));
		expect(kept.conflicts).toEqual([]);
		expect(kept.files.get(E)).toBe(go(paid, account('a.y', 'other'), cost('a.y', '6')));
		const both = go(ON, account('b', 'other'));
		const m = merge(ON, both, go(both, cost('b', '6')));
		expect(m.conflicts).toEqual([]);
		expect(m.files.get(E)).toBe(go(both, cost('b', '6')));
		// By hand: the purge alone would leave the amount without an account.
		const purged = ON.replace('length 1d', 'purge chargeset\n    length 1d');
		expect(merge(ON, purged, go(ON, cost('a.y', '5'))).conflicts).toHaveLength(1);
	});
	it('the same amount is kept once, and different tasks merge', () => {
		const same = go(ON, cost('a.y', '5'));
		expect(merge(ON, same, same).files.get(E)).toBe(same);
		const m = merge(ON, same, go(ON, pay('6'), cost('b', '7'), { type: 'turnOffCosts' }));
		expect(m.conflicts).toEqual([]);
		const { snap, index } = setup(m.files.get(E) ?? '');
		const of = (id: string) => taskCosts(snap, index, id)?.charge?.amount;
		expect(['a.y', 'a.m', 'b'].map(of)).toEqual(['5', '6', '7']);
		expect(costsState(snap, index).on).toBe(false);
	});
});
