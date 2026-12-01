// SPDX-License-Identifier: GPL-2.0-or-later
// The ends of a run inside a block's plan (ends.ts), through whole merges both ways round: each
// case must give the same conflicts in both orders, and take ours and take theirs must each keep
// what both sides hold and double nothing (swap-testing.ts `both`). The T6 review of the swap
// fixes found a copy the plan kept of an identical addition, or ours' held statement, inside a
// conflict whose other side lacked it, so taking that side lost what both sides wrote.
import { describe, expect, it } from 'vitest';
import { both, count, H, kinds } from './swap-testing';

const T = (body: string): string => `${H}task t "T" {\n${body}}\n`;
const P = (body: string): string => `project p "P" 2027-01-04 +3m {\n${body}}\n`;
const sub = (id: string): string => `  task ${id} "${id}" {\n    effort 1d\n  }\n`;

describe('a kept copy of an identical addition in a run that conflicts, its twin elsewhere', () => {
	it('stays outside the conflicts beside held and changed statements (review blocker)', () => {
		const r = both(
			T('  effort 1d\n  note "n"\n'),
			T('  priority 100\n  flags f\n  note "m"\n'),
			T('  note "k"\n  flags f\n  priority 200\n'),
		);
		expect(kinds(r.c)).toEqual(['attribute|note', 'attribute|priority']);
		for (const text of [r.ab, r.ba]) expect(count(text, /flags f/g)).toBe(1);
	});

	it('stays outside a conflict on the statement it replaced on one side (review C1)', () => {
		const r = both(
			P('  now 2027-01-04\n  timezone "UTC"\n  weekstartsmonday\n'),
			P('  now 2027-01-04\n  currency "EUR"\n  weekstartsmonday\n'),
			P('  currency "EUR"\n  now 2027-01-04\n  timezone "Europe/Berlin"\n  weekstartsmonday\n'),
		);
		expect(kinds(r.c)).toEqual(['attribute|timezone']);
		for (const text of [r.ab, r.ba]) expect(count(text, /currency "EUR"/g)).toBe(1);
	});

	it('stays outside the deletion conflict of the block beside it (review t2)', () => {
		const review = (e: string): string =>
			`task review "Review" {\n  task a "A" {\n    effort ${e}\n  }\n}\n`;
		const zed = 'task zed "New task" {\n  duration 9h\n}\n';
		const demo = 'task demo "Demo" {\n  duration 6h\n}\n';
		const r = both(
			`${H}${review('1d')}${demo}`,
			`${H}${zed}${review('2d')}${demo}`,
			`${H}${demo}${zed}`,
		);
		expect(kinds(r.c)).toEqual(['block|deleted-theirs']);
		for (const text of [r.ab, r.ba]) expect(count(text, /task zed/g)).toBe(1);
	});

	it('inside a run both sides added, is offered on both sides of its conflict (review A1)', () => {
		const at = (add: string): string => T(`  effort 1d\n${add}`);
		const r = both(at(''), at(`${sub('x1')}  flags f\n${sub('x2')}`), at(`  flags f\n${sub('y')}`));
		expect(kinds(r.c)).toEqual(['block|both-edited']);
		for (const text of [r.ab, r.ba]) expect(count(text, /flags f/g)).toBe(1);
	});

	it('with a comment on one copy only, is still never lost or doubled', () => {
		const at = (add: string): string => T(`  effort 1d\n${add}`);
		const r = both(
			at(''),
			at(`${sub('x1')}  flags f # why\n${sub('x2')}`),
			at(`  flags f\n${sub('y')}`),
		);
		for (const text of [r.ab, r.ba]) expect(count(text, /flags f/g)).toBe(1);
	});

	it('added at the top level in crossed order with other additions (seed 1619760066)', () => {
		const top = `${H}resource ann "Ann"\n`;
		const t = 'task t "T" {\n  effort 1d\n}\n';
		const r = both(
			`${top}${t}`,
			`${top}leaves holiday "Retreat" 2027-02-03 +3d\nflags extra\n${t}`,
			`${top}flags extra\nleaves holiday "Offsite" 2027-01-20 - 2027-01-22\n${t}`,
		);
		expect(kinds(r.c)).toEqual(['text|']);
		for (const text of [r.ab, r.ba]) expect(count(text, /flags extra/g)).toBe(1);
	});

	it('inside a conflicting run with its twin in another run fails the plan both ways round', () => {
		const r = both(
			T(`  effort 1d\n${sub('a')}`),
			T(`  effort 1d\n${sub('x1')}  flags f\n${sub('x2')}${sub('a')}`),
			T(`  effort 1d\n${sub('y')}${sub('a')}  flags f\n`),
		);
		expect(kinds(r.c)).toEqual(['block|both-edited']);
	});
});

describe('a held statement at a run’s end', () => {
	it('is its own conflict after the run’s (review: the end of ours’ run)', () => {
		const top = `${H}resource ann "Ann"\n`;
		const t = 'task t "T" {\n  effort 1d\n}\n';
		const kim = (body: string): string => `resource kim "Kim" {\n  ${body}\n}\n`;
		const r = both(
			`${top}${t}`,
			`${top}resource gus "Gus"\n${kim('email "k@example.org"')}${t}`,
			`${top}leaves holiday "Offsite" 2027-02-08\n${t}${kim('efficiency 1.2')}`,
		);
		expect(kinds(r.c)).toEqual(['block|added-twice', 'text|']);
		for (const text of [r.ab, r.ba]) expect(count(text, /resource kim/g)).toBe(1);
	});
});

describe('a kept copy standing in for its twin on the side that changed nothing else', () => {
	it('theirs keeps its commented copy and the base, ours deletes a statement there (standIn yields ours)', () => {
		const r = both(T('  note "n"\n'), T('  flags f\n'), T('  flags f # why\n  note "n"\n'));
		expect(r.c).toEqual([]);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /flags f # why/g)).toBe(1);
			expect(count(text, /flags f/g)).toBe(1);
			expect(text).not.toContain('note');
		}
	});
});
