// SPDX-License-Identifier: GPL-2.0-or-later
// The intents of release 6 against the wasm engine (phase-5.md 5.4), booted in Node by run-wasm.mjs:
// - the plan written gives no message and is scheduled as the case says (the tables in
//   depth-*-testing.ts); a refused change written by hand gets TaskJuggler's message;
// - edit after edit, drawn at random, gives no error but those only the schedule can tell.
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../engine/protocol';
import { applyIntent } from './apply';
import { ALLOCATIONS, ALLOCATIONS_REFUSED } from './depth-allocations-testing';
import { LIMITED, LIMITS_REFUSED } from './depth-limits-testing';
import { LINKS, LINKS_REFUSED } from './depth-links-testing';
import { FLAGGING, FLAGGING_REFUSED, SWAPS, SWAPS_REFUSED } from './depth-people-testing';
import { change } from './depth-testing';
import './link-ends';
import './replace-person';
import './resource-flags';
import './shifts';
import { setup, textsAfter } from './testing';
import { anyFlag, anyIntent, anyPlan, anySwap } from './depth-random-testing';
import { SHIFTS, SHIFTS_REFUSED } from './depth-shifts-testing';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
vi.setConfig({ testTimeout: 120_000 });

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
let revision = 0;
let booted: Promise<Engine> | null = null;
const [any] = loadCorpus();
const blank = any && (planRequest(any.plan, any.golden, 0) as ScheduleRequest);

async function schedule(text: string): Promise<ScheduleResult> {
	if (!blank) throw new Error('no golden plan');
	const engine = await (booted ??= bootNodeEngine({ log: () => {} }));
	const files = { 'plan.tjp': text };
	return engine.schedule({ ...blank, entry: 'plan.tjp', files, revision: ++revision });
}
const said = (r: ScheduleResult): string[] => r.messages.map((m) => m.id);

/**
 * What only the schedule can tell: work that no longer fits, and nobody free by chance. Not `deadlock`,
 * tasks that wait for each other.
 */
const BY_SCHEDULE = new Set([
	'allocate_no_assigned',
	'broken_persistence',
	'not_scheduled',
	'runaway',
	'runaway_competitor',
	'runaway_tasks',
	'sched_runaway',
	'task_pred_before',
	'task_succ_after',
	'unscheduled_task',
	'unscheduled_tasks',
]);

/** A task's dates and who works on it, by day (depth-testing.ts `plans`). */
function brief(r: ScheduleResult, key: string): string {
	const [scenario, id] = key.includes(':') ? (key.split(':') as [string, string]) : ['plan', key];
	const t0 = Date.parse(r.project?.start ?? '');
	const at = (m: number): string => new Date(t0 + m * 60_000).toISOString().slice(5, 16);
	const s = r.tasks.find((t) => t.id === id || t.id.endsWith(`.${id}`))?.scenarios[scenario];
	const days = new Map<string, number>();
	for (const b of r.bookings)
		if (b.scenario === scenario && (b.task === id || b.task.endsWith(`.${id}`)))
			for (const [from, to] of b.intervals) {
				const day = `${b.resource} ${at(from).slice(0, 5)}`;
				days.set(day, (days.get(day) ?? 0) + (to - from) / 60);
			}
	const dates = [s?.start, s?.end].map((m) => (m == null ? '-' : at(m).replace('T', ' ')));
	return `${dates.join(' > ')} | ${[...days].map(([d, h]) => `${d} ${h}h`).join(', ')}`;
}

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('release 6 on the engine', () => {
	it.each(
		[...ALLOCATIONS, ...LIMITED, ...SHIFTS, ...LINKS, ...SWAPS, ...FLAGGING].map(
			(c) => [c.name, c] as const,
		),
	)('%s', async (_n, c) => {
		const r = await schedule(change(c.plan, c.swaps));
		expect(said(r)).toEqual([]);
		const got = Object.keys(c.plans ?? {}).map((id) => [id, brief(r, id)]);
		expect(Object.fromEntries(got)).toEqual(c.plans ?? {});
	});

	const refused = [
		...ALLOCATIONS_REFUSED,
		...LIMITS_REFUSED,
		...SHIFTS_REFUSED,
		...LINKS_REFUSED,
		...SWAPS_REFUSED,
		...FLAGGING_REFUSED,
	];
	it.each(refused.flatMap((c) => (c.hand ? [[c.name, c, c.hand] as const] : [])))(
		'refused by TaskJuggler too: %s',
		async (_n, c, { swaps, says }) => {
			expect(said(await schedule(change(c.plan, swaps)))).toContain(says);
		},
	);

	it('any edits of a random plan, one after the other', async () => {
		let edits = 0;
		await fc.assert(
			fc.asyncProperty(
				anyPlan,
				fc.array(fc.oneof({ weight: 6, arbitrary: anyIntent }, anySwap, anyFlag), {
					minLength: 10,
					maxLength: 25,
				}),
				async (plan, intents) => {
					let text = plan;
					// A plan TaskJuggler complains about already proves nothing.
					if (said(await schedule(text)).length > 0) return;
					for (const intent of intents) {
						const s = setup(text);
						const r = applyIntent(s.snap, s.index, intent);
						if (r.status !== 'edit') continue;
						edits++;
						const before = text;
						text = textsAfter(s.snap, r)['plan.tjp'] as string;
						const ids = said(await schedule(text));
						const why = `${JSON.stringify(intent)}\n${before}\n${text}`;
						expect(
							ids.filter((id) => !BY_SCHEDULE.has(id)),
							why,
						).toEqual([]);
						if (ids.length > 0) text = before;
					}
				},
			),
			{
				// Each step of a shrink schedules a chain of plans again.
				endOnFailure: true,
				numRuns: Number(process.env['TJP_EDIT_ENGINE_RUNS'] ?? 30),
				...(process.env['FC_SEED'] ? { seed: Number(process.env['FC_SEED']) } : {}),
			},
		);
		expect(edits).toBeGreaterThan(20);
	}, 600_000);
});
