// SPDX-License-Identifier: GPL-2.0-or-later
// Moves inside a widened hunk (moves.ts): the statement tokens a side placed elsewhere among those
// it shares with the base, and a move beside the other side's change as one conflict, also a
// single-valued statement moved past a repeatable one (review round 5: "Take mine" said it twice).
import { describe, expect, it } from 'vitest';
import { movedOn } from './moves';
import { merge1 } from './testing';
import { both, kinds } from './swap-testing';

const k = (s: string): string => `\u0003${s}`;
const t = (s: string): string => `\u0002${s.split(' ')[0]}\u0000${s}`;

describe('movedOn', () => {
	it('names a keyed token that sits elsewhere among the shared ones', () => {
		expect([...movedOn([k('a'), k('b'), k('c')], [k('b'), k('c'), k('a')])]).toEqual([k('a')]);
	});

	it('ignores added, deleted, repeated and element tokens', () => {
		expect([...movedOn([k('a'), k('b')], [k('a'), k('x'), k('b')])]).toEqual([]);
		expect([...movedOn([k('a'), k('b')], [k('b')])]).toEqual([]);
		expect([...movedOn([t('x'), t('x'), k('a')], [k('a'), t('x'), t('x')])]).toEqual([]);
		expect([...movedOn(['\u0001head', k('a')], [k('a'), '\u0001head'])]).toEqual([]);
	});

	it('names a statement known by its text when it occurs once on each side (review round 5)', () => {
		expect([...movedOn([k('note'), t('flags a')], [t('flags a'), k('note')])].length).toBe(1);
	});
});

describe('a move beside the other side’s change', () => {
	const H = 'project p "P" 2027-01-04 +3m\n';
	const T = (body: string): string => `${H}task t "T" {\n${body}}\n`;

	it('is one conflict', () => {
		const m = merge1(
			T('  effort 1d\n  priority 3\n  note "n"\n'),
			T('  priority 3\n  note "n"\n  effort 1d\n'),
			T('  effort 1d\n  priority 4\n  note "n"\n'),
		);
		expect(m.conflicts.length).toBe(1);
	});

	it('merges cleanly when the other side left the hunk alone', () => {
		const m = merge1(
			T('  effort 1d\n  priority 3\n  note "n"\n'),
			T('  priority 3\n  note "n"\n  effort 1d\n'),
			T('  effort 1d\n  priority 3\n  note "n"\n'),
		);
		expect(m.conflicts).toEqual([]);
	});
});

describe('a single-valued statement one side changed in place and the other moved (review round 5)', () => {
	const H = 'project p "P" 2027-01-04 +3m\nflags a, f\nresource dev "Dev"\n';
	const T = (body: string): string => `${H}task t "T" {\n  effort 1d\n  allocate dev\n${body}}\n`;

	it('moved past a repeatable statement and changed alike: one conflict, never said twice', () => {
		const r = both(
			T('  note "n"\n  flags a\n'),
			T('  note "k"\n  flags a\n'),
			T('  flags a\n  note "k"\n  flags f\n'),
		);
		expect(kinds(r.c)).toEqual(['block|both-edited']);
	});

	it('moved and set to another value (review moveDiff)', () => {
		const r = both(
			T('  priority 300\n  flags a\n'),
			T('  priority 700\n  flags a\n'),
			T('  flags a\n  priority 900\n  flags f\n'),
		);
		expect(kinds(r.c)).toEqual(['block|both-edited']);
	});

	it('a repeatable statement moved while the other side added one of its kind beside it', () => {
		// The line diff saw B's move as two regions (a deletion and an addition); the hunk around
		// the deletion now takes in the addition too, by the statement's text (refine.ts).
		const r = both(
			T('  flags a\n  maxend 2027-03-01\n'),
			T('  flags f\n  flags a\n  maxend 2027-03-01\n'),
			T('  maxend 2027-03-01\n  flags a\n'),
		);
		for (const text of [r.ab, r.ba]) expect(text.match(/^  flags a$/gm)).toHaveLength(1);
	});

	it('moved on one side while the other only added beside it (review p2)', () => {
		const r = both(
			T('  note "n"\n  priority 300\n  flags a\n'),
			T('  flags f\n  note "n"\n  priority 300\n  flags a\n'),
			T('  flags a\n  note "k"\n'),
		);
		expect(kinds(r.c)).toEqual(['block|both-edited']);
	});
});
