// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { mayWrite } from './costs-macros';
import { setup } from './testing';

const HEAD = 'project p "P" 2026-01-05 +6m\naccount dev "Dev"\n';
/** Whether the one call in the task may write a chargeset. */
const may = (macros: string, call: string): boolean => {
	const { snap, index } = setup(`${HEAD}${macros}\ntask a "A" {\n  ${call}\n}\n`);
	const calls = index.tasks.get('a')?.bodyMacroCalls ?? [];
	expect(calls).toHaveLength(1);
	return mayWrite(snap, index, calls, ['chargeset', 'charge']).length > 0;
};

describe('mayWrite', () => {
	it('reads the macro, its arguments and the macros it calls', () => {
		expect(may('macro m [ priority 700 ]', '${m}')).toBe(false);
		expect(may('macro m [ task ${1} "S" { duration 1d } ]', '${m "s"}')).toBe(false);
		expect(may('macro m [ chargeset dev ]', '${m}')).toBe(true);
		expect(may('macro n [ chargeset dev ]\nmacro m [ ${n} ]', '${m}')).toBe(true);
		expect(may('macro n [ priority 700 ]\nmacro m [ ${n} ]', '${m}')).toBe(false);
		expect(may('macro m [ ${1} ]', '${m "chargeset dev"}')).toBe(true);
		expect(may('macro m [ ${1} dev ]', '${m "priority 7"}')).toBe(false);
	});
	it('counts what it cannot read', () => {
		expect(may('macro n [ x ]', '${m}')).toBe(true);
		expect(may('macro n [ x ]', '${?m}')).toBe(false);
		expect(may('macro m [ $(HOME) ]', '${m}')).toBe(true);
		expect(may('macro m [ ${${1}} ]', '${m "x"}')).toBe(true);
	});
	it('takes every definition of a name, and ends with one that calls itself', () => {
		const two = 'macro m [ priority 7 ]\nmacro m [ chargeset dev ]';
		expect(may(two, '${m}')).toBe(true);
		expect(may('macro m [ ${m} ]', '${m}')).toBe(false);
	});
});
