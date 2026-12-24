// SPDX-License-Identifier: GPL-2.0-or-later
// Moves in small random plans whose accounts partly come from macros and scenario statements (costs-move.ts), on the
// wasm engine: a move that is let through leaves every task the cost and the revenue it had, in each scenario, with
// costs on or off; what cannot be seen is refused.
// Needs the built engine; skipped without it unless TJP_EDIT_ENGINE=1. COSTS_DUMP names a folder that gets every
// moved plan, to be given to native TaskJuggler.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { ScheduleResult } from '../../../engine/protocol';
import { applyIntent } from './apply';
import './costs';
import { HAS_ENGINE, run } from './freeze-testing';
import { setup, textsAfter } from './testing';

vi.setConfig({ testTimeout: 3_000_000 });
const SEED = Number(process.env['FC_SEED'] ?? 11);
const RUNS = Number(process.env['COSTS_ENGINE_RUNS'] ?? 25);
const DUMP = process.env['COSTS_DUMP'];
const E = 'plan.tjp';

const HEAD = `project p "P" 2026-01-05 +6m {
  timezone "UTC"
  scenario plan "Plan" { scenario slow "Slow" }
}
account cost "Cost" {
  account labor "Labor"
  account other "Other"
}
account revenue "Revenue"
balance cost revenue
macro lab [ chargeset labor ]
macro rev [ purge chargeset chargeset revenue ]
macro nest [ \${rev} ]
macro plain [ priority 600 ]
macro any [ \${1} ]
`;
const account = fc.constantFrom(
	...['', '', 'chargeset labor', 'chargeset revenue', 'purge chargeset\nchargeset other'],
	...['${lab}', '${rev}', '${nest}', '${plain}', '${any "purge chargeset chargeset revenue"}'],
	...['${any "priority 700"}', 'purge chargeset\nchargeset labor\nslow:chargeset revenue'],
);
const amount = fc.constantFrom('', 'charge 5 onstart', 'charge 70 onend', 'slow:charge 9 onend');
const leaf = fc.record({ account, amount });
const group = fc.record({ account, inside: fc.array(leaf, { minLength: 1, maxLength: 2 }) });
const plan = fc.record({
	groups: fc.array(fc.record({ account, inside: fc.array(group, { maxLength: 2 }), leaf }), {
		minLength: 2,
		maxLength: 3,
	}),
	on: fc.boolean(),
});
type Of<T> = T extends fc.Arbitrary<infer X> ? X : never;

const lines = (l: readonly string[]): string => l.filter((x) => x !== '').join('\n');
const leafText = (id: string, l: Of<typeof leaf>): string =>
	lines([`task ${id} "${id}" {`, l.account, 'length 1d', l.amount, '}']);
const textOf = (p: Of<typeof plan>): string =>
	HEAD +
	lines(
		p.groups.map((g, i) =>
			lines([
				`task g${i} "G" {`,
				g.account,
				leafText(`l${i}`, g.leaf),
				...g.inside.map((h, j) =>
					lines([
						`task h${i}${j} "H" {`,
						h.account,
						...h.inside.map((l, k) => leafText(`m${i}${j}${k}`, l)),
						'}',
					]),
				),
				'}',
			]),
		),
	) +
	'\n';

/** The cost and the revenue of each leaf in each scenario, by the last part of its id (ids are unique). */
const amounts = (r: ScheduleResult): string[] =>
	Object.entries(r.costs?.scenarios ?? {})
		.flatMap(([s, { tasks }]) =>
			Object.entries(tasks)
				.filter(([id]) => /[lm]\d+$/.test(id))
				.map(([id, c]) => `${s} ${id.split('.').at(-1)} ${c.cost.total} ${c.revenue.total}`),
		)
		.filter((x) => !x.endsWith(' 0 0'))
		.sort();

describe.skipIf(!HAS_ENGINE)('moves past hidden accounts on the engine', () => {
	it('keep every amount on its side, or are refused', async () => {
		const n = { plans: 0, moved: 0, hidden: 0, amounts: 0 };
		await fc.assert(
			fc.asyncProperty(plan, fc.array(fc.nat(), { minLength: 6, maxLength: 6 }), async (p, at) => {
				const text = textOf(p);
				const was = await run({ [E]: text }, E);
				if (!was.ok) return;
				n.plans++;
				// With costs off the same plan has no balance, and what a move does is asked with it again.
				const [cut, put] = p.on ? ['', ''] : ['balance cost revenue\n', '# off\n'];
				const s = setup(text.replace(cut, put));
				const ids = [...s.index.tasks.keys()];
				for (let i = 0; i < 6; i += 2) {
					const task = ids[(at[i] ?? 0) % ids.length] ?? '';
					const parent = [null, ...ids.filter((id) => /g\d$|h\d\d$/.test(id))][
						(at[i + 1] ?? 0) % (1 + ids.filter((id) => /g\d$|h\d\d$/.test(id)).length)
					];
					const intent = { type: 'moveTask', task, parent: parent ?? null, index: 0 } as const;
					const r = applyIntent(s.snap, s.index, intent);
					if (r.status !== 'edit') {
						if (r.status === 'refused' && r.reason === 'cost-hidden') n.hidden++;
						continue;
					}
					const moved = (textsAfter(s.snap, r)[E] ?? '').replace(put, cut);
					n.moved++;
					if (DUMP) fs.writeFileSync(path.join(DUMP, `mv-${SEED}-${n.moved}.tjp`), moved);
					const now = await run({ [E]: moved }, E);
					const errors = now.messages.filter((m) => /error|fatal/.test(m.level)).map((m) => m.id);
					expect([now.ok, errors], JSON.stringify(intent)).toEqual([true, []]);
					expect(amounts(now), `${JSON.stringify(intent)}\n${moved}`).toEqual(amounts(was));
					n.amounts += amounts(now).length;
				}
			}),
			{ numRuns: RUNS, seed: SEED },
		);
		if (DUMP) fs.appendFileSync(path.join(DUMP, 'count.txt'), `${SEED} ${JSON.stringify(n)}\n`);
		expect(n.moved).toBeGreaterThan(0);
		expect(n.hidden).toBeGreaterThan(0);
		expect(n.amounts).toBeGreaterThan(0);
	});
});
