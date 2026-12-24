// SPDX-License-Identifier: GPL-2.0-or-later
// Accounts and amounts in different blocks of a merge (charges.ts). charges.engine.test.ts gives the results
// to the engine.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../edit/apply';
import '../edit/costs';
import { taskCosts } from '../edit/costs-read';
import { setup, textsAfter } from '../edit/testing';
import type { EditIntent } from '../edit/types';
import { mergeAll, resolveEach } from './testing';

const E = 'plan.tjp';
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
  }
  task z "Z" {
    length 1d
    charge 50 onstart
  }
}
task b "B" {
  chargeset other
  task y "Y" {
    length 1d
  }
}
task n "N" {
  task k "K" {
    length 1d
  }
  task l "L" {
    length 1d
  }
}
`;
const go = (text: string, ...intents: EditIntent[]): string =>
	intents.reduce((t, intent) => {
		const { snap, index } = setup(t);
		const r = applyIntent(snap, index, intent);
		if (r.status !== 'edit') throw new Error(JSON.stringify([intent, r]));
		return textsAfter(snap, r)[E] ?? '';
	}, text);
const merged = (base: string, ours: string, theirs: string) =>
	mergeAll(E, { [E]: base }, { [E]: ours }, { [E]: theirs });
const pair = (one: EditIntent[], two: EditIntent[], base = PLAN) => {
	const m = merged(base, go(base, ...one), go(base, ...two));
	return {
		m,
		text: m.files.get(E) ?? '',
		ours: resolveEach(m, 'ours').get(E) ?? '',
		theirs: resolveEach(m, 'theirs').get(E) ?? '',
	};
};
const cost = (task: string, amount: string | null): EditIntent => ({
	type: 'setFixedCost',
	task,
	cost: amount === null ? null : { amount, when: 'onstart' },
});
const account = (task: string, id: string | null): EditIntent => ({
	type: 'setTaskAccount',
	task,
	account: id,
});
const move = (task: string, parent: string | null, index = 0): EditIntent => ({
	type: 'moveTask',
	task,
	parent,
	index,
});
/** `account amount` of a task in a text. */
const of = (text: string, id: string): string => {
	const { snap, index } = setup(text);
	const c = taskCosts(snap, index, id);
	return `${c?.account?.ids.join('+') ?? '-'} ${c?.charge?.amount ?? '-'}`;
};

describe('an amount and an account in different blocks', () => {
	it('is a conflict when the group gets an account of the other kind', () => {
		const r = pair([account('n', 'revenue')], [cost('n.l', '20')]);
		expect(r.m.conflicts).toHaveLength(1);
		expect(r.m.conflicts[0]).toMatchObject({
			subject: { kind: 'block', change: 'both-edited', owner: { id: 'n.l', name: 'L' } },
			ours: '  task l "L" {\n    length 1d\n  }\n',
			theirs:
				'  task l "L" {\n    length 1d\n    purge chargeset\n    chargeset labor\n    charge 20 onstart\n  }\n',
		});
		for (const text of [r.ours, r.theirs]) expect(of(text, 'n.k')).toBe('revenue -');
	});
	it('is a conflict when the group loses its account', () => {
		const r = pair([cost('a.z', null), account('a', null)], [cost('a.x', '70')]);
		expect([of(r.ours, 'a.x'), of(r.theirs, 'a.x')]).toEqual(['- -', 'labor 70']);
		expect(r.m.conflicts).toHaveLength(1);
	});
	it('is written once when both give the same account', () => {
		const r = pair([account('n', 'labor')], [cost('n.k', '20')]);
		expect(r.m.conflicts).toEqual([]);
		expect(r.text).toBe(
			PLAN.replace('"N" {\n', '"N" {\n  chargeset labor\n').replace(
				/("K" \{\n    length 1d\n)/,
				'$1    charge 20 onstart\n',
			),
		);
		expect(pair([cost('n.k', '20')], [account('n', 'labor')]).text).toBe(r.text);
		expect(of(pair([cost('n', '9')], [account('n.k', 'labor')]).text, 'n.k')).toBe('labor -');
	});
	it('is a conflict when they give two of one kind', () => {
		const r = pair([account('n', 'other')], [cost('n.k', '20')]);
		expect([of(r.ours, 'n.k'), of(r.theirs, 'n.k')]).toEqual(['other -', 'labor 20']);
		const s = pair([cost('n', '9')], [account('n.k', 'other')]);
		expect([of(s.ours, 'n.k'), of(s.theirs, 'n.k')]).toEqual(['labor -', 'other -']);
		expect(of(s.theirs, 'n')).toBe('labor 9');
	});
	it('goes to an account in the one that was divided', () => {
		const sub: EditIntent = { type: 'addAccount', name: 'Sub', parent: 'labor' };
		const free = go(PLAN, account('a', 'other'));
		const r = pair([sub], [account('a.z', 'labor')], free);
		expect([of(r.ours, 'a.z'), of(r.theirs, 'a.z')]).toEqual(['other 50', 'sub 50']);
	});
	it('does not turn a cost into income', () => {
		const r = pair([account('a', 'revenue')], [cost('a.x', '70')]);
		expect([of(r.ours, 'a.x'), of(r.theirs, 'a.x')]).toEqual(['revenue -', 'labor 70']);
		expect(of(r.theirs, 'a.z')).toBe('revenue 50');
		// On the same side it is no surprise.
		const s = pair([account('a', 'other')], [cost('a.x', '70')]);
		expect(s.m.conflicts).toEqual([]);
		expect(of(s.text, 'a.x')).toBe('other 70');
	});
	it('sees an account on the line after its keyword', () => {
		const base = PLAN.replace('chargeset labor\n', 'chargeset\n    labor\n');
		const m = merged(
			base,
			base.replace('    labor\n', '    revenue\n'),
			go(base, cost('a.x', '70')),
		);
		expect(m.conflicts).toHaveLength(1);
	});
	it('says the same with the sides swapped', () => {
		const [one, two] = [[account('n', 'revenue')], [cost('n.l', '20')]];
		const [r, s] = [pair(one, two), pair(two, one)];
		expect([s.ours, s.theirs]).toEqual([r.theirs, r.ours]);
	});
});

describe('turning costs on', () => {
	const off = PLAN.replace(HEAD, 'project p "P" 2026-01-05 +6m\n').replaceAll(
		/ *(chargeset|charge) .*\n/g,
		'',
	);
	const on: EditIntent = { type: 'setUpCosts', rate: '400', currency: 'USD' };
	it('against a move gives two plans that hold together', () => {
		const r = pair([on], [move('b', 'a')], off);
		expect(r.m.conflicts.length).toBeGreaterThan(0);
		expect(r.theirs).not.toContain('chargeset');
		expect(of(r.ours, 'a')).toBe('labor -');
		for (const text of [r.ours, r.theirs]) {
			const { index, snap } = setup(text);
			expect(index.tasks.has(text === r.ours ? 'b' : 'a.b')).toBe(true);
			expect(snap.files.get(E)?.text.length).toBe(text.length);
		}
	});
	it('meets a task moved to where the group has the account already', () => {
		const r = pair([on], [move('b', 'n', 2)], off);
		if (r.m.conflicts.length === 0) expect(of(r.text, 'n.b')).toBe('labor -');
		expect(r.ours).toContain('chargeset labor');
	});
});

describe('what is left alone', () => {
	it('is a plan whose own version is wrong already, and one without costs', () => {
		const wrong = PLAN.replace('"K" {\n', '"K" {\n    charge 5 onstart\n');
		const m = merged(wrong, wrong.replace('"A"', '"AA"'), wrong.replace('"B"', '"BB"'));
		expect(m.conflicts).toEqual([]);
	});
	it('is a group whose account changes for amounts nobody touched', () => {
		const longer: EditIntent = { type: 'setAttr', task: 'a.z', attr: 'length', value: '2d' };
		const r = pair([account('a', 'revenue')], [longer]);
		expect(r.m.conflicts).toEqual([]);
		expect(of(r.text, 'a.z')).toBe('revenue 50');
	});
	it('is the renamed top of the accounts', () => {
		const r = merged(PLAN, PLAN.replaceAll(/\bcost\b/g, 'spend'), go(PLAN, cost('a.x', '7')));
		expect(r.conflicts).toEqual([]);
	});
});

describe('a macro in the way', () => {
	it('leaves the choice between the two versions', () => {
		const base = PLAN.replace(HEAD, `${HEAD}macro m [ chargeset labor ]\n`);
		const ours = go(base, account('n', 'other'));
		const theirs = base.replace('"K" {\n', '"K" {\n    ${m}\n    charge 5 onstart\n');
		const m = merged(base, ours, theirs);
		expect(m.conflicts).toHaveLength(1);
		expect(m.conflicts[0]?.subject).toEqual({ kind: 'text' });
		expect(resolveEach(m, 'ours').get(E)).toBe(ours);
		expect(resolveEach(m, 'theirs').get(E)).toBe(theirs);
	});
});

describe('several files', () => {
	it('reads the accounts of a group from the file that includes it', () => {
		const files = (group: string, body: string) => ({
			[E]: `${HEAD}include "a.tji"\ntask g "G" {${group}}\ninclude "b.tji" { taskprefix g }\n`,
			'a.tji': 'task o "O" { length 1d }\n',
			'b.tji': `task t "T" {\n  length 1d\n${body}}\n`,
		});
		const m = mergeAll(
			E,
			files('', ''),
			files(' chargeset revenue ', ''),
			files('', '  chargeset labor\n  charge 5 onstart\n'),
		);
		expect(m.conflicts).toHaveLength(1);
		expect(m.conflicts[0]).toMatchObject({ file: 'b.tji', subject: { kind: 'block' } });
		expect(resolveEach(m, 'theirs').get('b.tji')).toContain(
			'  purge chargeset\n  chargeset labor\n  charge 5 onstart\n',
		);
		expect(resolveEach(m, 'ours').get('b.tji')).toBe('task t "T" {\n  length 1d\n}\n');
	});
});
