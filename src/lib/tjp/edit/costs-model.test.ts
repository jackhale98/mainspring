// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { firstUsable, planCosts, sideOf } from './costs-model';
import { setup } from './testing';

const HEAD = 'project p "P" 2026-01-05 +6m\n';
const plan = (text: string | Record<string, string>) => {
	const { snap, index } = setup(typeof text === 'string' ? HEAD + text : text);
	return { p: planCosts(snap, index), snap, index };
};
const ACCOUNTS = `account cost "Cost" {
  account labor "Labor"
  account crew "Crew" { aggregate resources account inner "Inner" }
}
account revenue "Revenue"
`;

describe('planCosts', () => {
	it('reads the accounts with what they are in', () => {
		const { p } = plan(`${ACCOUNTS}supplement account labor { account own "Own" }\n`);
		expect(p.accounts.map((a) => [a.id, a.parent, a.top, a.group, a.people])).toEqual([
			['cost', null, 'cost', true, false],
			['labor', 'cost', 'cost', true, false],
			['crew', 'cost', 'cost', true, true],
			['inner', 'crew', 'cost', false, true],
			['revenue', null, 'revenue', false, false],
			['own', 'labor', 'cost', false, false],
		]);
		expect(p.on).toBeNull();
	});
	it('takes the last balance, and none for accounts that are not there', () => {
		const on = (lines: string) => plan(ACCOUNTS + lines).p.on;
		expect(on('balance cost revenue\n')).toEqual({ cost: 'cost', revenue: 'revenue' });
		expect(on('balance cost revenue\nbalance revenue cost\n')).toEqual({
			cost: 'revenue',
			revenue: 'cost',
		});
		expect(on('balance cost revenue\nbalance -\n')).toBeNull();
		expect(on('balance cost gone\n')).toBeNull();
	});
	it('says what may hide accounts and rates', () => {
		const hidden = (text: string) => {
			const { p } = plan(ACCOUNTS + text);
			return [p.hidden, p.hiddenRate];
		};
		expect(hidden('')).toEqual([null, null]);
		expect(hidden('macro m [ account x "X" ]\n${m}\n')).toEqual(['macro', null]);
		expect(hidden('macro m [ rate 5 ]\n${m}\n')).toEqual([null, 'macro']);
		expect(hidden('macro m [ task ${1} "T" ]\n${m "t"}\n')).toEqual([null, null]);
		const { p } = plan({
			'plan.tjp': `${HEAD}include "a.tji" { accountprefix cost }\n`,
			'a.tji': 'account x "X"\n',
		});
		expect(p.hidden).toBe('prefix');
	});
	it('reads the files in the order TaskJuggler does', () => {
		const { p } = plan({
			'plan.tjp': `${HEAD}include "a.tji"\naccount z "Z"\nrate 7\n`,
			'a.tji': 'account x "X"\nrate 5\n',
		});
		expect(p.accounts.map((a) => a.id)).toEqual(['x', 'z']);
		expect(p.rates.map((r) => r.ids)).toEqual([['5'], ['7']]);
	});
});

describe('sideOf and firstUsable', () => {
	it('goes by the top-level account', () => {
		const { p, snap, index } = plan(
			`task t "T"\n${ACCOUNTS}balance cost revenue\ntask u "U"\naccount more "More"\n`,
		);
		expect(['cost', 'labor', 'revenue', 'more', 'gone'].map((id) => sideOf(p, id))).toEqual([
			'cost',
			'cost',
			'revenue',
			null,
			null,
		]);
		const at = (id: string) => index.tasks.get(id)?.decl.header ?? null;
		expect(firstUsable(snap, p, 'cost', at('u'))?.id).toBe('labor');
		expect(firstUsable(snap, p, 'cost', at('t'))).toBeNull();
		expect(firstUsable(snap, p, 'crew')).toBeNull();
	});
});
