// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { costsState, taskCosts } from '../tjp/edit/costs-read';
import { setup } from '../tjp/edit/testing';
import { accountOptions } from './account-options';

const HEAD = `project p "P" 2026-01-05 +6m
account cost "Cost" { account labor "Labor" account other "Other" }
account revenue "Revenue"
account apart "Apart"
balance cost revenue
`;
const options = (text: string, task: string) => {
	const { snap, index } = setup(HEAD + text);
	const o = accountOptions(
		costsState(snap, index),
		taskCosts(snap, index, task)!,
		index.tasks.get(task)!.children.length > 0,
	);
	return { ...o, groups: o.groups.map((g) => `${g.side}: ${g.list.map((a) => a.id).join(' ')}`) };
};

describe('accountOptions', () => {
	it('offers a task both sides, and what its group has', () => {
		const plan = 'task a "A" { chargeset labor task b "B" { purge chargeset chargeset other } }\n';
		expect(options(plan, 'a.b')).toEqual({
			own: 'other',
			inherit: true,
			groups: ['cost: labor other', 'revenue: revenue'],
			other: null,
		});
	});

	it('does not offer a payment the cost account of its group', () => {
		const paid = (purge: string): string =>
			`task a "A" { chargeset labor task m "M" { milestone ${purge} charge 9000 onstart } }\n`;
		expect(options(paid('purge chargeset chargeset revenue'), 'a.m')).toMatchObject({
			own: 'revenue',
			inherit: false,
			groups: ['revenue: revenue'],
		});
	});

	it('keeps a group with others in it on its side', () => {
		const plan = `task a "A" { chargeset labor
  task g "G" { purge chargeset chargeset revenue task m "M" { milestone charge 5000 onstart } }
  task h "H" { purge chargeset chargeset other task x "X" { duration 1d } }
}\n`;
		expect(options(plan, 'a.g')).toMatchObject({ inherit: false, groups: ['revenue: revenue'] });
		expect(options(plan, 'a.h')).toMatchObject({ inherit: true, groups: ['cost: labor other'] });
	});

	it('offers none only where no amount would be left without an account', () => {
		expect(
			options('task a "A" { chargeset labor charge 5 onend duration 1d }\n', 'a'),
		).toMatchObject({
			own: 'labor',
			inherit: false,
		});
		expect(options('task a "A" { chargeset labor duration 1d }\n', 'a').inherit).toBe(true);
		expect(options('task a "A" { duration 1d }\n', 'a')).toMatchObject({ own: '', inherit: true });
	});

	it('names an account of its own that does not count', () => {
		expect(options('task a "A" { chargeset apart duration 1d }\n', 'a').other).toBe('apart');
	});
});
