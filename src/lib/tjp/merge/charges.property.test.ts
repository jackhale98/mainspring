// SPDX-License-Identifier: GPL-2.0-or-later
// Random pairs of edits about costs, merged (charges.ts): whatever is chosen, no plan has costs TaskJuggler
// refuses, and no amount changes its side. charges.engine.test.ts asks the engine.
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { after, BASES, faults, pairOf, step } from './charges-testing';

vi.setConfig({ testTimeout: 600_000 });
const SEED = Number(process.env['FC_SEED'] ?? 49);
const RUNS = Number(process.env['CHARGES_RUNS'] ?? 150);

describe('two people on the costs of one plan', () => {
	it('get a plan whose costs hold together, whatever they choose', () => {
		const side = fc.array(step, { minLength: 1, maxLength: 3 });
		const n = { clean: 0, conflict: 0 };
		fc.assert(
			fc.property(fc.constantFrom(...BASES), side, side, (base, a, b) => {
				const [ours, theirs] = [after(base, a), after(base, b)];
				const p = pairOf(base, ours, theirs);
				n[p.merge.conflicts.length > 0 ? 'conflict' : 'clean']++;
				for (const r of p.results) expect(faults(p, r.text), r.take).toEqual([]);
				const back = pairOf(base, theirs, ours);
				expect(back.merge.conflicts.length).toBe(p.merge.conflicts.length);
			}),
			{ numRuns: RUNS, seed: SEED },
		);
		expect(n.clean).toBeGreaterThan(RUNS / 10);
		expect(n.conflict).toBeGreaterThan(RUNS / 10);
	});
});
