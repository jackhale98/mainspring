// SPDX-License-Identifier: GPL-2.0-or-later
// The questions of the views (`CostsApi`) that costs.test.ts does not ask beside an edit.
import { describe, expect, it } from 'vitest';
import {
	accountChoices,
	costsState,
	foundAccounts,
	giveAccounts,
	leftOut,
	personRate,
	taskCosts,
} from './costs-read';
import { planCosts } from './costs-model';
import { setup } from './testing';

const HEAD = 'project p "P" 2026-01-05 +6m\n';
const ACCOUNTS =
	'account cost "Cost" { account labor "Labor" account crew "Crew" { aggregate resources } }\naccount revenue "Revenue"\n';
const open = (text: string) => {
	const { snap, index } = setup(HEAD + text);
	return [snap, index] as const;
};

describe('costsState', () => {
	it('finds the accounts of an earlier time by their names', () => {
		const found = (text: string) => {
			const [ws, index] = open(text);
			return foundAccounts(ws, planCosts(ws, index));
		};
		expect(found(ACCOUNTS)).toEqual({ cost: 'cost', revenue: 'revenue' });
		expect(found('account Expenses "E"\naccount income_2 "I"\n')).toEqual({
			cost: 'Expenses',
			revenue: 'income_2',
		});
		expect(found(`${ACCOUNTS}account costs "More"\n`)).toBeNull();
		expect(costsState(...open(ACCOUNTS))).toMatchObject({ on: false, choose: false, lock: null });
	});
	it('offers the accounts a task can be charged to', () => {
		const state = costsState(...open(`${ACCOUNTS}balance cost revenue\n`));
		expect(accountChoices(state, 'cost').map((a) => a.id)).toEqual(['labor']);
		expect(accountChoices(state, 'revenue').map((a) => a.id)).toEqual(['revenue']);
	});
});

describe('personRate', () => {
	it('is the own rate, the group above, or the plan', () => {
		const [ws, index] = open(
			'rate 5\nresource g "G" { rate 7 resource a "A" resource b "B" { rate 9 } }\nresource c "C"\nrate 6\nresource d "D"\n',
		);
		expect(personRate(ws, index, 'a')).toEqual({
			own: null,
			inherited: { amount: '7', from: 'g' },
			lock: null,
		});
		expect(personRate(ws, index, 'b')).toMatchObject({ own: '9', inherited: { amount: '7' } });
		expect(personRate(ws, index, 'c')?.inherited).toEqual({ amount: '5', from: null });
		expect(personRate(ws, index, 'd')?.inherited).toEqual({ amount: '6', from: null });
		expect(personRate(ws, index, 'nobody')).toBeNull();
	});
	it('is locked by a macro that may write one, and by no other', () => {
		const lock = (macro: string) =>
			personRate(...open(`macro m [ ${macro} ]\nresource a "A" { \${m} }\n`), 'a')?.lock;
		expect(lock('rate 5')).toBe('macro');
		expect(lock('efficiency 0.5')).toBeNull();
	});
});

describe('tasks', () => {
	const text = `${ACCOUNTS}balance cost revenue
task a "A" { chargeset labor task b "B" { charge 5 onstart } task m "M" { purge chargeset chargeset revenue milestone charge 9 onend } }
task c "C" { task d "D" { chargeset labor } task e "E" }
`;
	it('say what they cost, and which amounts follow their account', () => {
		const [ws, index] = open(text);
		expect(taskCosts(ws, index, 'a')).toMatchObject({ follow: ['a.b'], chargeIs: 'cost' });
		expect(taskCosts(ws, index, 'a.m')).toMatchObject({
			chargeIs: 'payment',
			charge: { amount: '9', when: 'onend' },
			inherited: { ids: ['labor'], from: 'a' },
		});
		expect(taskCosts(ws, index, 'gone')).toBeNull();
	});
	it('without an account are listed at the top, and get one below it', () => {
		const [ws, index] = open(text);
		expect(leftOut(ws, index)).toEqual(['c']);
		expect(giveAccounts(ws, index, ['c.d', 'c.e'])?.intents).toEqual([
			{ type: 'setTaskAccount', task: 'c.e', account: 'labor' },
		]);
	});
});
