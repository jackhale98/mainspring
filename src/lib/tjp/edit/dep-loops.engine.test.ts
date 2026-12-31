// SPDX-License-Identifier: GPL-2.0-or-later
// The loop check (dep-graph.ts `graphLoops`, dep-loops.ts) against TaskJuggler's own, in the wasm
// engine booted in Node (engine/golden/run-wasm.mjs): random small plans, dense in milestones,
// containers and links to starts and ends, get the same answer from both: a loop its check finds,
// or none; a cycle the check misses (the stack then overflows) is one the edit API calls a cycle. The property test beside
// it compares the walk only with a second copy of itself, so a misreading of TaskJuggler that is
// in both copies shows here alone (nightly 2026-12-28: the direction after a milestone).
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bootNodeEngine } from '../../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleResult } from '../../../engine/protocol';
import { graphLoops } from './dep-graph';
import { setup } from './testing';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
const RUNS = Number(process.env['LOOP_ENGINE_RUNS'] ?? 300);
const SEED = Number(process.env['FC_SEED'] ?? 20261228);
/** What stops a plan before its loop check: reading it, a link it cannot take, a task without a way to be placed. */
const EARLY = /^(task_depend|milestone_|container_|task_underspecified|onstart_|onend_|.*_error$)/;

interface Drawn {
	readonly parents: number[];
	readonly kinds: string[];
	readonly links: { from: number; to: number; mixed: boolean; onEnd: boolean; macro: boolean }[];
}

const KINDS = ['milestone', 'milestone', 'milestone', 'duration 1d', 'duration 1d scheduling alap'];

const drawn: fc.Arbitrary<Drawn> = fc.integer({ min: 3, max: 9 }).chain((n) =>
	fc.record({
		parents: fc.tuple(
			...Array.from({ length: n }, (_, i) =>
				i === 0 ? fc.constant(-1) : fc.integer({ min: -1, max: i - 1 }),
			),
		),
		kinds: fc.array(fc.constantFrom(...KINDS), { minLength: n, maxLength: n }),
		links: fc.uniqueArray(
			fc.record({
				from: fc.nat(n - 1),
				to: fc.nat(n - 1),
				// Both forms on one task are often refused before the loop check: one in eight links mixes.
				mixed: fc.nat(7).map((x) => x === 0),
				onEnd: fc.boolean(),
				// Written through a macro, which the index gives no target (dep-macros.ts).
				macro: fc.nat(3).map((x) => x === 0),
			}),
			{ minLength: 2, maxLength: n + 3, selector: (l) => `${l.from} ${l.to} ${l.mixed}` },
		),
	}),
);

/** The plan's text; links between a task and its own container are left out (refused before the loop check). */
function planText(d: Drawn): string {
	const id = (i: number): string => {
		const p = d.parents[i] ?? -1;
		return p < 0 ? `t${i}` : `${id(p)}.t${i}`;
	};
	const within = (a: number, b: number): boolean =>
		id(b) === id(a) || id(b).startsWith(`${id(a)}.`);
	const macros: string[] = [];
	const target = (l: Drawn['links'][number]): string => {
		const ref = `${id(l.to)} { ${l.onEnd ? 'onend' : 'onstart'} }`;
		return l.macro ? `\${M${macros.push(`macro M${macros.length} [ ${ref} ]\n`) - 1}}` : ref;
	};
	const task = (i: number, pad: string): string => {
		const kids = d.parents.flatMap((p, j) => (p === i ? [j] : []));
		// Links come after the children, which would inherit them.
		const links = d.links
			.filter((l) => l.from === i && !within(l.from, l.to) && !within(l.to, l.from))
			.map((l) => ({ ...l, precedes: l.mixed !== (d.kinds[i] ?? '').includes('alap') }))
			.map((l) => `${pad}  ${l.precedes ? 'precedes' : 'depends'} ${target(l)}\n`);
		const own =
			kids.length > 0 ? kids.map((k) => task(k, `${pad}  `)) : [`${pad}  ${d.kinds[i]}\n`];
		return `${pad}task t${i} "T${i}" {\n${[...own, ...links].join('')}${pad}}\n`;
	};
	const roots = d.parents.flatMap((p, i) => (p < 0 ? [task(i, '')] : []));
	return `project p "P" 2026-01-05 +3m\n${macros.join('')}${roots.join('')}`;
}

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('loop check against TaskJuggler', () => {
	it(`finds the loops TaskJuggler finds, and no others (${RUNS} plans)`, async () => {
		let engine = await bootNodeEngine({ log: () => {} });
		let revision = 0;
		const wrong: string[] = [];
		const count = { loop: 0, overflow: 0, none: 0, skipped: 0 };
		for (const d of fc.sample(drawn, { numRuns: RUNS, seed: SEED })) {
			const text = planText(d);
			const s = setup(text);
			const ours = [...graphLoops(s.snap, s.index).values()][0];
			let theirs: keyof typeof count;
			let ok = false;
			try {
				const r = engine.schedule({
					files: { 'plan.tjp': text },
					entry: 'plan.tjp',
					revision: ++revision,
					options: {},
				}) as ScheduleResult;
				ok = r.ok;
				const early = r.messages.some((m) => m.level === 'error' && EARLY.test(m.id));
				if (r.messages.some((m) => m.id === 'loop_detected')) theirs = 'loop';
				// A plan refused before the loop check says nothing about it.
				else theirs = early ? 'skipped' : 'none';
			} catch (e) {
				if (!String(e).includes('stack level too deep')) throw e;
				theirs = 'overflow';
				engine = await bootNodeEngine({ log: () => {} });
			}
			count[theirs]++;
			if (theirs === 'skipped') continue;
			// Loops are exactly TaskJuggler's. A cycle its check misses overflows the stack or, short of
			// that, still never schedules.
			const same = ours?.loop === (theirs === 'loop');
			const cycle = theirs === 'overflow' ? ours?.cycle : !(ours?.cycle && ok);
			if (!same || !cycle) {
				wrong.push(
					`TaskJuggler: ${theirs}, ok ${ok}; the edit API: ${JSON.stringify(ours)}\n${text}`,
				);
			}
		}
		expect(wrong.slice(0, 3).join('\n'), `${wrong.length} plans differ`).toBe('');
		// Every answer occurs, so the comparison means something.
		const seen = JSON.stringify(count);
		expect(count.loop, seen).toBeGreaterThan(RUNS / 20);
		expect(count.none, seen).toBeGreaterThan(RUNS / 20);
		expect(count.overflow, seen).toBeGreaterThan(0);
	}, 180_000);
});
