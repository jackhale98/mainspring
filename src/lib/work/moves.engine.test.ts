// SPDX-License-Identifier: GPL-2.0-or-later
// Moving a card records progress and nothing else (phase-5.md, release 1, done when 2 and 3): every
// move of every task of a plan that tracks progress, and of a plan with a milestone, is one `complete` statement in the text,
// and TaskJuggler (the wasm engine, in Node) gives the same schedule as before but for that value and
// what TaskJuggler derives from it: every gauge, and a group's expected progress (schema v4), which
// averages its children's recorded values. A task's own expected progress comes from the dates alone.
// Needs the built engine (npm run build:engine); skipped without it, except with TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { NodeEngine } from '../../engine/runtime';
import type { ScheduleResult } from '../../engine/protocol';
import { bootNodeEngine } from '../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../tests/grammar/corpus';
import { filesAfter, fixtureFrom, goldenResult, manipulation } from '../gantt/intents-testing';
import { finishScenario } from '../schedule/finish';
import { golden } from '../tjp/index/testing';
import { percentFor, workItems } from './items';
import { COLUMNS } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';

const TRACKED = 'syn-06-scenarios-tracking';
function tracked(): ReturnType<typeof fixtureFrom> {
	const ws = golden(TRACKED).snapshot();
	const files = Object.fromEntries([...ws.files].map(([p, f]) => [p, f.text.toString()]));
	return fixtureFrom(files, ws.entry, goldenResult(TRACKED));
}

/** The schedule without the one value a move may change and what follows from it. */
const dates = (r: ScheduleResult): unknown => {
	const groups = new Set(r.tasks.map((t) => t.parent));
	return {
		bookings: r.bookings,
		messages: r.messages.map((m) => m.id),
		tasks: r.tasks.map((t) => ({
			id: t.id,
			scenarios: Object.fromEntries(
				Object.entries(t.scenarios).map(([k, s]) => {
					const expectedComplete = groups.has(t.id) ? null : s.expectedComplete;
					return [k, { ...s, complete: null, gauge: null, expectedComplete }];
				}),
			),
		})),
	};
};

/** Lines of a file that are not a `complete` statement. */
const others = (text: string): string[] =>
	text.split('\n').filter((l) => !/^\s*complete \d+$/.test(l));
const completes = (text: string): number => text.split('\n').length - others(text).length;

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('moving a card', () => {
	let engine: NodeEngine;
	let revision = 0;
	beforeAll(async () => {
		engine = (await bootNodeEngine({ log: () => {} })) as NodeEngine;
	}, 120_000);

	it.each([
		['the plan that tracks progress', tracked],
		['the manipulation plan', manipulation],
	] as const)(
		'records progress and moves no date: %s',
		(_, make) => {
			const fx = make();
			const entry = fx.snap.entry;
			const run = (files: Record<string, string>): ScheduleResult =>
				engine.schedule({ files, entry, revision: ++revision, options: {} });
			const original = Object.fromEntries([...fx.snap.files.keys()].map((p) => [p, fx.text(p)]));
			const before = run(original);
			const scenario = finishScenario(before) as string;
			let moves = 0;
			for (const item of workItems(before, scenario)) {
				// A task made by a macro is refused as everywhere: it has no text of its own to write in.
				if (fx.index.tasks.get(item.task)?.textOnly) continue;
				for (const to of COLUMNS) {
					const percent = percentFor(to, item);
					if (percent === null) continue;
					const files = filesAfter(fx, { type: 'progress', task: item.task, percent });
					const changed = Object.keys(files).filter((p) => files[p] !== original[p]);
					expect(changed).toHaveLength(1);
					const [was, is] = [original[changed[0]!]!, files[changed[0]!]!];
					expect(others(is)).toEqual(others(was));
					expect(completes(is) - completes(was)).toBe(item.recorded === null ? 1 : 0);
					const after = run(files);
					expect(dates(after), `${item.task} to ${to}`).toEqual(dates(before));
					const moved = workItems(after, scenario).find((i) => i.task === item.task);
					expect(moved?.column).toBe(to);
					moves++;
				}
			}
			expect(moves).toBeGreaterThan(6);
		},
		120_000,
	);
});
