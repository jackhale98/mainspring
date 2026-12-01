// SPDX-License-Identifier: GPL-2.0-or-later
// Moves inside a widened hunk (moves.ts): the keyed tokens a side placed elsewhere among those it
// shares with the base, and a move beside the other side's change as one conflict.
import { describe, expect, it } from 'vitest';
import { movedOn } from './moves';
import { merge1 } from './testing';

const k = (s: string): string => `\u0003${s}`;

describe('movedOn', () => {
	it('names a keyed token that sits elsewhere among the shared ones', () => {
		expect([...movedOn([k('a'), k('b'), k('c')], [k('b'), k('c'), k('a')])]).toEqual([k('a')]);
	});

	it('ignores added, deleted and unkeyed tokens', () => {
		expect([...movedOn([k('a'), k('b')], [k('a'), k('x'), k('b')])]).toEqual([]);
		expect([...movedOn([k('a'), k('b')], [k('b')])]).toEqual([]);
		expect([...movedOn(['\u0002x', k('a')], [k('a'), '\u0002x'])]).toEqual([]);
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
