// SPDX-License-Identifier: GPL-2.0-or-later
// Lines and the three-way line regions (lines.ts).
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { diff3Merge } from 'node-diff3';
import { diff3Regions, lineStarts, merge3, sameRange, splitLines, trueConflict } from './lines';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };

describe('splitLines', () => {
	it('splits on \\n only, keeping \\r, a BOM and the last line without one', () => {
		expect(splitLines('﻿a\r\nb\rc\n\nd')).toEqual(['﻿a\r\n', 'b\rc\n', '\n', 'd']);
		expect(splitLines('')).toEqual([]);
		expect(lineStarts(['ab\n', 'c'])).toEqual([0, 3, 4]);
	});

	it('joins back to the text', () => {
		fc.assert(
			fc.property(fc.string({ unit: fc.constantFrom('a', '\n', '\r', '�', ' ') }), (t) => {
				expect(splitLines(t).join('')).toBe(t);
			}),
			SEED,
		);
	});
});

/** The merged lines of the regions, ours in a conflict; and whether there was one. */
function apply(
	o: string[],
	a: string[],
	b: string[],
	limit?: number,
): { out: string[]; conflict: boolean } {
	const out: string[] = [];
	let conflict = false;
	for (const r of diff3Regions(o, a, b, limit)) {
		const [side, ix] = r.kind === 'same' ? [o, r.o] : r.kind === 'theirs' ? [b, r.b] : [a, r.a];
		if (trueConflict(r, a, b)) conflict = true;
		out.push(...side.slice(ix[0], ix[1]));
	}
	return { out, conflict };
}

describe('diff3Regions', () => {
	it('partitions every side, each region with its range on every side', () => {
		const o = ['a', 'b', 'c', 'd'];
		const a = ['a', 'B', 'c', 'd'];
		const b = ['a', 'b', 'c', 'D', 'e'];
		const rs = diff3Regions(o, a, b);
		expect(rs.map((r) => [r.kind, r.o, r.a, r.b])).toEqual([
			['same', [0, 1], [0, 1], [0, 1]],
			['ours', [1, 2], [1, 2], [1, 2]],
			['same', [2, 3], [2, 3], [2, 3]],
			['theirs', [3, 4], [3, 4], [3, 5]],
		]);
		expect(apply(o, a, b)).toEqual({ out: ['a', 'B', 'c', 'D', 'e'], conflict: false });
	});

	it('makes changes on adjacent lines one conflict (refinement splits them)', () => {
		const rs = diff3Regions(['a', 'b', 'c'], ['A', 'b', 'c'], ['a', 'B', 'c']);
		expect(rs.map((r) => r.kind)).toEqual(['conflict', 'same']);
	});

	it('reports a false conflict (both made the same change) as a conflict with equal sides', () => {
		const [r] = diff3Regions(['a'], ['b'], ['b']);
		expect(r?.kind).toBe('conflict');
		expect(r && trueConflict(r, ['b'], ['b'])).toBe(false);
		expect(sameRange(['x', 'b'], [1, 2], ['b'], [0, 1])).toBe(true);
	});

	it('keeps the laws on random line lists, also large ones split at anchors', () => {
		const line = fc.constantFrom('}', '  effort 1d', 'task a', 'task b', '', 'x', 'y', 'z');
		const lines = fc.array(line, { maxLength: 120 });
		fc.assert(
			fc.property(lines, lines, (o, x) => {
				expect(apply(o, x, o)).toEqual({ out: x, conflict: false });
				expect(apply(o, o, x)).toEqual({ out: x, conflict: false });
				expect(apply(o, x, x)).toEqual({ out: x, conflict: false });
			}),
			{ ...SEED, numRuns: 200 },
		);
	});

	it('merges large files with many repeated lines quickly', () => {
		const base = Array.from({ length: 6000 }, (_, i) => (i % 3 === 2 ? '}' : `task t${i} {`));
		const a = [...base];
		const b = [...base];
		for (let i = 10; i < 6000; i += 300) a[i] = `${a[i]} # a`;
		for (let i = 160; i < 6000; i += 300) b[i] = `${b[i]} # b`;
		const t0 = performance.now();
		const { conflict, out } = apply(base, a, b);
		expect(conflict).toBe(false);
		expect(out.filter((l) => l.includes('#'))).toHaveLength(40);
		expect(performance.now() - t0).toBeLessThan(500);
	});
});

describe('merge3', () => {
	it('takes the one side that changed, equal changes, or nothing', () => {
		expect(merge3('o', 'a', 'o')).toBe('a');
		expect(merge3('o', 'o', 'b')).toBe('b');
		expect(merge3('o', 'x', 'x')).toBe('x');
		expect(merge3('o', 'a', 'b')).toBeNull();
	});
});

/** An edit at base lines [from, to): its new lines, and the side(s) that make it. */
interface Op {
	readonly from: number;
	readonly to: number;
	readonly insert: readonly string[];
	readonly who: 'a' | 'b' | 'both';
}

const applyOps = (
	base: readonly string[],
	ops: readonly Op[],
	side: 'a' | 'b' | null,
): string[] => {
	const out = [...base];
	for (const op of [...ops].sort((x, y) => y.from - x.from)) {
		if (side === null || op.who === side || op.who === 'both') {
			out.splice(op.from, op.to - op.from, ...op.insert);
		}
	}
	return out;
};

/**
 * A base and edits at least two lines apart, as base-position operations; `repeated` draws base
 * lines with repeats (as a plan has `}` and blank lines), else every base line is unique.
 */
const caseArb = (repeated: boolean) =>
	fc
		.array(
			repeated
				? fc.oneof(
						fc.constantFrom('}', '{', '', '  effort 1d'),
						fc.integer({ min: 0, max: 40 }).map((n) => `u${n}`),
					)
				: fc.constant(''),
			{ minLength: 4, maxLength: repeated ? 50 : 120 },
		)
		.map((base) => (repeated ? base : base.map((_, i) => `line ${i}`)))
		.chain((base) =>
			fc
				.array(
					fc.record({
						at: fc.nat({ max: base.length }),
						len: fc.nat({ max: 3 }),
						n: fc.nat({ max: 3 }),
						who: fc.constantFrom<Op['who']>('a', 'b', 'both'),
					}),
					{ maxLength: 8 },
				)
				.map((raw) => {
					const ops: Op[] = [];
					let next = 0;
					let fresh = 0;
					for (const r of [...raw].sort((x, y) => x.at - y.at)) {
						const from = Math.max(r.at, next);
						const to = Math.min(base.length, from + r.len);
						if (from > base.length || (to === from && r.n === 0)) continue;
						const insert = Array.from({ length: r.n }, () => `new ${fresh++}`);
						ops.push({ from, to, insert, who: r.who });
						next = to + 2;
					}
					return { base, ops };
				}),
		);

const MODES = [
	['diffed whole', undefined],
	['split at anchors everywhere', 0],
] as const;

describe('diff3Regions against ground truth', () => {
	it('merges an edit both sides made alike once (review M1)', () => {
		const o = splitLines('}\ntask t21 {\n}\n}\n}\n');
		const a = splitLines('}\ntask t21 {\n}\n}\n');
		const b = splitLines('task t21 {\n}\n}\n');
		expect(apply(o, a, b)).toEqual({ out: b, conflict: false });
	});

	it.each(MODES)('merges unambiguous edits exactly, also a shared one once (%s)', (_, limit) => {
		fc.assert(
			fc.property(caseArb(false), ({ base, ops }) => {
				const expected = applyOps(base, ops, null);
				const mine = apply(base, applyOps(base, ops, 'a'), applyOps(base, ops, 'b'), limit);
				expect(mine).toEqual({ out: expected, conflict: false });
			}),
			{ ...SEED, numRuns: 1000 },
		);
	});

	it.each(MODES)(
		'among repeated lines, is clean and right wherever plain diff3Merge is (%s)',
		(_, limit) => {
			// With repeated lines a two-way diff may place an edit on other equal lines, so no line
			// merge can always give the edits' text; plain diff3Merge is the bar.
			let right = 0;
			fc.assert(
				fc.property(caseArb(true), ({ base, ops }) => {
					const a = applyOps(base, ops, 'a');
					const b = applyOps(base, ops, 'b');
					const expected = applyOps(base, ops, null);
					const mine = apply(base, a, b, limit);
					const plain = diff3Merge(a, base, b);
					const plainOut = plain.every((r) => r.ok) ? plain.flatMap((r) => r.ok ?? []) : null;
					if (limit === undefined && plainOut) {
						expect(mine).toEqual({ out: plainOut, conflict: false });
					}
					if (plainOut && JSON.stringify(plainOut) === JSON.stringify(expected)) {
						right++;
						expect(mine).toEqual({ out: expected, conflict: false });
					}
				}),
				{ ...SEED, numRuns: 2000 },
			);
			console.info(`repeated lines: plain diff3Merge and this merge right on ${right} of 2000`);
			expect(right).toBeGreaterThan(1000);
		},
	);
});

describe('large chunks without anchors (review N5)', () => {
	const time = (
		o: string[],
		a: string[],
		b: string[],
	): { ms: number; out: string[]; conflict: boolean } => {
		const t0 = performance.now();
		const r = apply(o, a, b);
		return { ms: performance.now() - t0, ...r };
	};
	const edit = (xs: string[], i: number, line: string): string[] =>
		xs.map((l, k) => (k === i ? line : l));

	it.each([
		['3,000 identical macro-call lines', Array.from({ length: 3000 }, () => '  ${m}\n')],
		[
			'4,000 alternating } and effort lines',
			Array.from({ length: 4000 }, (_, i) => (i % 2 ? '}\n' : '  effort 1d\n')),
		],
		[
			'a 5,000-line note of repeated lines',
			['task a "A" {\n', '  note "\n', ...Array.from({ length: 5000 }, () => 'x\n'), '"\n', '}\n'],
		],
	])('merges %s with one edit per side within 300 ms', (_, base) => {
		const a = edit(base, 100, 'ours\n');
		const b = edit(base, base.length - 100, 'theirs\n');
		const r = time(base, a, b);
		console.info(`N5 ${_}: ${r.ms.toFixed(1)} ms`);
		expect(r.conflict).toBe(false);
		expect(r.out).toEqual(edit(a, base.length - 100, 'theirs\n'));
		expect(r.ms).toBeLessThan(300);
	});

	it('merges a pasted copy of 1,500 lines of a plan within 300 ms', () => {
		const plan = splitLines(
			readFileSync(
				new URL('../../../../engine/golden/plans/fedora-res/f-20.tjp', import.meta.url),
				'utf8',
			),
		);
		const base = plan.slice(0, 1500);
		const a = edit(base, 10, '# ours\n');
		const b = [...base, ...base];
		const r = time(base, a, b);
		console.info(`N5 pasted copy: ${r.ms.toFixed(1)} ms, ${r.conflict ? 'a conflict' : 'clean'}`);
		// Theirs' copy may land next to ours' edit (a conflict); clean, the edit is in it once.
		if (!r.conflict) {
			expect(r.out).toHaveLength(3000);
			expect(r.out.filter((l) => l === '# ours\n')).toHaveLength(1);
		}
		expect(r.ms).toBeLessThan(300);
	});
});

describe('large chunks without anchors: a shared edit is never applied twice (N5, M1)', () => {
	it('gives the edits’ text or a conflict', () => {
		fc.assert(
			fc.property(
				fc.integer({ min: 2000, max: 6000 }),
				fc.integer({ min: 0, max: 1999 }),
				fc.integer({ min: 0, max: 1999 }),
				fc.integer({ min: 0, max: 1999 }),
				(n, shared, ea, eb) => {
					const base = Array.from({ length: n }, (_, i) => (i % 3 === 0 ? '}\n' : 'x\n'));
					fc.pre(Math.abs(ea - shared) > 3 && Math.abs(eb - shared) > 3 && Math.abs(ea - eb) > 3);
					const ops: Op[] = [
						{ from: shared, to: shared + 1, insert: [], who: 'both' },
						{ from: ea, to: ea + 1, insert: ['ours\n'], who: 'a' },
						{ from: eb, to: eb + 1, insert: ['theirs\n'], who: 'b' },
					];
					const r = apply(base, applyOps(base, ops, 'a'), applyOps(base, ops, 'b'));
					if (!r.conflict) expect(r.out).toEqual(applyOps(base, ops, null));
				},
			),
			{ ...SEED, numRuns: 100 },
		);
	});
});

describe('anchors do not depend on which side is ours (merge property seed 1727813312)', () => {
	// One side moves a block above its neighbour, the other swaps two lines inside it: the lines
	// once in all three lists are out of order on both sides, and the anchors kept were the
	// longest run in ours' order first, so the swapped merge cut other chunks and diffed apart.
	const swapped = (rs: ReturnType<typeof diff3Regions>): string[] =>
		rs.map((r) => {
			const kind = r.kind === 'ours' ? 'theirs' : r.kind === 'theirs' ? 'ours' : r.kind;
			return JSON.stringify({ kind, o: r.o, a: r.b, b: r.a });
		});
	const mirrored = (o: string[], a: string[], b: string[], limit?: number): void => {
		const ab = diff3Regions(o, a, b, limit).map((r) => JSON.stringify(r));
		expect(swapped(diff3Regions(o, b, a, limit))).toEqual(ab);
	};

	it('gives mirrored regions when each side reorders the anchors its own way', () => {
		mirrored(['e\n', '}\n', 'b\n'], ['}\n', 'b\n', 'e\n'], ['b\n', 'e\n', '}\n'], 0);
	});

	it('gives mirrored regions for any three lists of lines (anchors at every size)', () => {
		const line = fc.constantFrom('a\n', 'b\n', 'c\n', 'd\n', 'e\n', 'f\n', '}\n', 'g\n');
		const list = fc.array(line, { maxLength: 8 });
		fc.assert(
			fc.property(list, list, list, fc.constantFrom(0, 1, 4), (o, a, b, limit) =>
				mirrored(o, a, b, limit),
			),
			{ ...SEED, numRuns: 2000 },
		);
	});
});
