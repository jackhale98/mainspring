// SPDX-License-Identifier: GPL-2.0-or-later
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nearRanges } from './near';

/** `a` with the ranges taken from `b`. */
const patched = (a: string, b: string): string => {
	let out = '';
	let at = 0;
	for (const r of nearRanges(a, b)) {
		out += a.slice(at, r.fromA) + b.slice(r.fromB, r.toB);
		at = r.toA;
	}
	return out + a.slice(at);
};

describe('nearRanges', () => {
	it('names each place that differs', () => {
		const a = Array.from({ length: 200 }, (_, i) => `line ${i}\n`).join('');
		const b = a.replace('line 5\n', '').replace('line 90\n', 'line 90\nnew\n').replace('199', 'x');
		expect(nearRanges(a, b).map((r) => b.slice(r.fromB, r.toB))).toEqual(['', 'new\n', 'line x\n']);
		expect(patched(a, b)).toBe(b);
		expect(nearRanges(a, a)).toEqual([]);
	});
	it('gives the other text, whatever the two are', () => {
		const text = fc
			.array(fc.constantFrom('a\n', 'b\n', 'c\n', 'dd\n', '\n'), { maxLength: 30 })
			.map((l) => l.join(''));
		fc.assert(fc.property(text, text, (a, b) => patched(a, b) === b));
	});
});
