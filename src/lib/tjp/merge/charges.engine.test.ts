// SPDX-License-Identifier: GPL-2.0-or-later
// The merged costs of random pairs of edits against the wasm engine (charges.ts): the clean result, and each choice
// of a conflict, is a plan TaskJuggler schedules whenever both versions are, and it counts each amount as cost or as
// revenue as in a version that has it.
// Needs the built engine; skipped without it unless TJP_EDIT_ENGINE=1. CHARGES_DUMP names a folder that
// gets every result as a plan, to be given to native TaskJuggler.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { ScheduleResult } from '../../../engine/protocol';
import { HAS_ENGINE, run } from '../edit/freeze-testing';
import { after, BASES, E, pairOf, read, step } from './charges-testing';

vi.setConfig({ testTimeout: 3_000_000 });
const SEED = Number(process.env['FC_SEED'] ?? 7);
const RUNS = Number(process.env['CHARGES_ENGINE_RUNS'] ?? 25);
const DUMP = process.env['CHARGES_DUMP'];

const seen = new Map<string, Promise<ScheduleResult>>();
const schedule = (text: string): Promise<ScheduleResult> => {
	let r = seen.get(text);
	if (!r) seen.set(text, (r = run({ [E]: text }, E)));
	return r;
};
const errors = (r: ScheduleResult): string[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal').map((m) => m.id);

/** What each task with an amount and no work counts for: its amount, and cost, revenue or both. */
function kinds(text: string, r: ScheduleResult): Map<string, string> {
	const tasks = Object.values(r.costs?.scenarios ?? {})[0]?.tasks ?? {};
	return new Map(
		[...read(text)].flatMap(([id, t]) => {
			const c = tasks[id];
			const leaf = !r.tasks.some((x) => x.parent === id);
			if (!c || !leaf || t.charge === '' || /^0 /.test(t.charge)) return [];
			return [[id, `${t.charge} ${c.cost.total !== 0} ${c.revenue.total !== 0}`] as const];
		}),
	);
}

describe.skipIf(!HAS_ENGINE)('merged costs on the engine', () => {
	it('schedule, with each amount on its side', async () => {
		const side = fc.array(step, { minLength: 1, maxLength: 3 });
		const n = { pairs: 0, clean: 0, results: 0, amounts: 0 };
		await fc.assert(
			fc.asyncProperty(fc.constantFrom(...BASES), side, side, async (base, a, b) => {
				const p = pairOf(base, after(base, a), after(base, b));
				const [ours, theirs] = [await schedule(p.ours), await schedule(p.theirs)];
				if (!ours.ok || !theirs.ok) return;
				n.pairs++;
				if (p.merge.conflicts.length === 0) n.clean++;
				const had = [kinds(p.ours, ours), kinds(p.theirs, theirs)];
				for (const { take, text } of p.results) {
					const r = await schedule(text);
					if (DUMP) fs.writeFileSync(path.join(DUMP, `${SEED}-${n.pairs}-${n.results}.tjp`), text);
					n.results++;
					expect([r.ok, errors(r)], take).toEqual([true, []]);
					for (const [id, kind] of kinds(text, r)) {
						const amount = kind.replace(/ \w+ \w+$/, '');
						const from = had.flatMap((h) => h.get(id) ?? []).filter((k) => k.startsWith(amount));
						if (from.length === 0) continue;
						n.amounts++;
						expect(from, `${take} ${id}`).toContain(kind);
					}
				}
			}),
			{ numRuns: RUNS, seed: SEED },
		);
		if (DUMP) fs.appendFileSync(path.join(DUMP, 'count.txt'), `${SEED} ${JSON.stringify(n)}\n`);
		expect(n.clean).toBeGreaterThan(0);
		expect(n.results).toBeGreaterThan(n.pairs);
		expect(n.amounts).toBeGreaterThan(0);
	});
});
