// SPDX-License-Identifier: GPL-2.0-or-later
// 13.1 "Every one-side change is in a clean result" (phase-4.md 8.1 #2, 13.1): when two random
// edit-API sides merge with no conflict, every word either side added to a file is in the merged
// file (words, not lines: both sides editing one `task x { ... }` line come out as a block of
// several lines, which is the merge's layout and no loss), and a file only one side changed comes
// out as that side's text. Nothing a person wrote is
// dropped by a clean merge; commutation (merge.property.test.ts) pins the exact text, this is the
// weaker law that also holds for the pairs that test has to skip. FC_SEED / MERGE_RUNS as there.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mergeWorkspace } from '../../sync/merge';
import { ENFORCED } from '../../../../tests/fidelity/families';
import { twoSides } from './sides-testing';
import { contextOf, filesOf } from './testing';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['MERGE_RUNS'] ?? 60);
// Even draws: fast-check prefers small and large numbers, and as seeds those are the same few plans again.
const seeds = fc.noBias(fc.integer({ min: 1, max: 0x7fffffff }));

const wordsOf = (t: string): Set<string> => new Set(t.split(/[\s{}]+/).filter((w) => w !== ''));

describe('a clean merge drops nothing either side added (13.1)', { timeout: 300_000 }, () => {
	it('keeps every added word, and a file one side changed as that side wrote it', () => {
		let clean = 0;
		fc.assert(
			fc.property(seeds, (seed) => {
				const s = twoSides(seed, ENFORCED, seed % 2 === 0 ? 3 : 0);
				fc.pre(s !== null);
				if (!s) return;
				const m = mergeWorkspace(
					filesOf(s.p.files),
					filesOf(s.a.files),
					filesOf(s.b.files),
					contextOf(s.p.entry, s.a.files),
				);
				fc.pre(m.conflicts.length === 0);
				clean++;
				const out = new Map(m.files);
				for (const side of [s.a.files, s.b.files]) {
					for (const [f, text] of Object.entries(side)) {
						const merged = wordsOf(out.get(f) ?? '');
						const before = wordsOf(s.p.files[f] ?? '');
						const added = [...wordsOf(text)].filter((l) => !before.has(l));
						expect(
							added.filter((l) => !merged.has(l)),
							`${s.p.name} ${f}`,
						).toEqual([]);
					}
				}
				for (const f of Object.keys(s.p.files)) {
					const [pt, at, bt] = [s.p.files[f], s.a.files[f], s.b.files[f]];
					if (bt === pt && at !== undefined) expect(out.get(f), f).toBe(at);
					if (at === pt && bt !== undefined) expect(out.get(f), f).toBe(bt);
				}
			}),
			{ ...SEED, numRuns: RUNS },
		);
		expect(clean).toBeGreaterThan(0);
	});
});
