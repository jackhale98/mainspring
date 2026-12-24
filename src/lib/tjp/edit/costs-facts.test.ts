// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { costsOf, idsOf, setText } from './costs-facts';
import { setup } from './testing';

const HEAD =
	'project p "P" 2026-01-05 +6m { scenario plan "Plan" { scenario slow "Slow" } }\n' +
	'account c "C" { account l "L" account o "O" }\naccount r "R"\n';
const facts = (text: string | Record<string, string>) => {
	const all = typeof text === 'string' ? HEAD + text : text;
	const { snap, index } = setup(all);
	const costs = costsOf(snap, index);
	return (id: string) => {
		const sym = index.tasks.get(id);
		if (!sym) throw new Error(id);
		const f = costs.of(sym);
		return {
			own: f.own.map((s) => s.what),
			locks: f.own.map((s) => s.lock),
			inherited: idsOf(f.inherited),
			inForce: idsOf(f.inForce),
			unknown: f.unknown,
			texts: f.own.filter((s) => s.what === 'set').map((s) => setText(snap, s)),
			hidden: costs.hidden(sym).length,
		};
	};
};

describe('the accounts of a task', () => {
	it('come from above, with its own added, and purge empties them', () => {
		const of = facts(
			'task a "A" { chargeset l\n task b "B" { chargeset r task c "C" }\n task d "D" { purge chargeset task e "E" { chargeset o charge 5 onend } } }\n',
		);
		expect(of('a')).toMatchObject({ inherited: [], inForce: ['l'], unknown: null });
		expect(of('a.b.c').inForce).toEqual(['l', 'r']);
		expect(of('a.d')).toMatchObject({ inherited: ['l'], inForce: [], own: ['purge'] });
		expect(of('a.d.e')).toMatchObject({ inForce: ['o'], own: ['set', 'charge'] });
	});
	it('are those read before its header', () => {
		const of = facts(
			'task a "A" {\n task b "B"\n}\nsupplement task a { chargeset l\n task c "C" }\n',
		);
		expect(of('a.b').inForce).toEqual([]);
		expect(of('a.c').inForce).toEqual(['l']);
	});
	it('may be divided, for a time the app does not write, or for a scenario', () => {
		const of = facts(
			'task a "A" { chargeset l 40%, o 60%\n charge 5 perhour }\ntask b "B" { chargeset l\n slow:charge 5 onstart }\ntask s "S" { slow:chargeset l }\n',
		);
		expect(of('a')).toMatchObject({ locks: ['split', 'unit'], texts: ['l 40%, o 60%'] });
		expect(of('b')).toMatchObject({ locks: [null, 'scenario'], unknown: null });
		expect(of('s')).toMatchObject({ inForce: [], unknown: 'scenario', hidden: 1 });
	});
});

describe('a macro call', () => {
	const macros = 'macro set [ chargeset l ]\nmacro step [ task ${1} "S" { duration 1d } ]\n';
	it('hides the account only with a word about costs', () => {
		const of = facts(
			`${macros}task a "A" { duration 1d \${set}\n task x "X" }\ntask b "B" { duration 1d \${step "s"}\n task y "Y" }\n`,
		);
		expect([of('a').unknown, of('a.x').unknown]).toEqual(['macro', 'macro']);
		expect([of('b').unknown, of('b.y').unknown]).toEqual([null, null]);
	});
	it('right behind a chargeset locks it, and hides it only when it may go on with it', () => {
		const text = (call: string) =>
			`${macros}macro share [ , o 60% ]\ntask a "A" {\n  chargeset l\n  ${call}\n  task x "X"\n}\n`;
		expect(facts(text('${step "s"}'))('a')).toMatchObject({
			locks: ['macro'],
			inForce: ['l'],
			texts: ['l'],
			unknown: null,
		});
		for (const call of ['${share}', '${set}', '${gone}'])
			expect(facts(text(call))('a.x').unknown).toBe('macro');
	});
});
