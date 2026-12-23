// SPDX-License-Identifier: GPL-2.0-or-later
// The import against the wasm engine, booted in Node by run-wasm.mjs: every written file and random ones
// (testing/random.ts) are scheduled without an error, and the report on dates lists what differs from the
// file and no other. Needs the built engine (npm run build:engine); skipped without it unless
// TJP_EDIT_ENGINE=1. `MSP_RUNS` and `FC_SEED` for more random ones.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../engine/protocol';
import { dateChanges } from './compare';
import { convertProject } from './convert';
import { readProject } from './read';
import { FIXTURES, importFixture, importText, LATE_SHARE } from './testing/fixtures';
import { anyProject } from './testing/random';
import type { Imported } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
vi.setConfig({ testTimeout: 120_000 });

let revision = 0;
let booted: ReturnType<typeof bootNodeEngine> | null = null;
const [any] = loadCorpus();
const blank = any && (planRequest(any.plan, any.golden, 0) as ScheduleRequest);

async function schedule(i: Imported): Promise<ScheduleResult> {
	if (!blank) throw new Error('no golden plan');
	const engine = await (booted ??= bootNodeEngine({ log: () => {} }));
	const files = Object.fromEntries(i.files);
	return engine.schedule({ ...blank, entry: i.entry, files, revision: ++revision });
}
const refused = (r: ScheduleResult): string[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal').map((m) => m.text);

const when = (t: number): string =>
	new Date(t * 60_000).toISOString().slice(5, 16).replace('T', ' ');

/**
 * Task: where TaskJuggler puts it. `exact` has what a plan decides by itself: work of one person, lags, a
 * holiday, leave. All others have a reason in the notes, or are one of these two:
 * - TaskJuggler does a half day first thing in the morning, so the work ends at noon and what follows may
 *   start then.
 * - Finish to finish is planned back from the later task.
 */
const CHANGES: Record<string, Record<string, string>> = {
	baselines: {},
	constraints: { not_finished_before: '03-02 00:00 > 03-02 17:00' },
	details: {},
	durations: { long_lunch: '03-02 00:00 > 03-02 08:45' },
	exact: {
		half_time: '03-02 08:00 > 03-09 12:00',
		part_timer: '03-09 13:00 > 03-12 12:00',
	},
	header: {},
	'left-out': {
		interrupted: '03-02 08:00 > 03-03 17:00',
		waits_for_another_file: '03-02 00:00 > 03-02 17:00',
		overtime: '03-04 08:00 > 03-05 10:00',
	},
	links: {
		overlaps_a: '03-03 17:00 > 03-04 17:00',
		short: '03-05 08:00 > 03-05 17:00',
	},
	outline: {},
	people: { books: '03-02 08:00 > 03-05 12:00' },
	'start-to-start': {},
	work: {
		half_days: '03-02 08:00 > 03-05 12:00',
		together: '03-05 13:00 > 03-09 12:00',
		print: '03-09 13:00 > 03-10 12:00',
		not_even: '03-10 13:00 > 03-12 12:00',
	},
};

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('the import on the engine', () => {
	it.each(FIXTURES)('%s', async (name) => {
		const i = importFixture(name);
		const r = await schedule(i);
		expect(refused(r)).toEqual([]);
		const changes = dateChanges(r, i.dates).map((c) => [
			c.task,
			c.now && `${when(c.now.start)} > ${when(c.now.end)}`,
		]);
		expect(Object.fromEntries(changes)).toEqual(CHANGES[name]);
	});

	it.each(['Pacific/Auckland', 'Asia/Kolkata', 'America/New_York'])(
		'has the same dates in %s',
		async (zone) => {
			const i = importFixture('exact', zone);
			const r = await schedule(i);
			expect(refused(r)).toEqual([]);
			expect(dateChanges(r, i.dates).map((c) => c.task)).toEqual(
				Object.keys(CHANGES['exact'] ?? {}),
			);
		},
	);

	it('a small share that waits for other work of the same person is in the frame', async () => {
		expect(refused(await schedule(importText(LATE_SHARE)))).toEqual([]);
	});

	it('any file of Project is scheduled', async () => {
		await fc.assert(
			fc.asyncProperty(anyProject, async (text) => {
				const read = readProject(new TextEncoder().encode(text));
				if (!read.ok) return;
				const i = convertProject(read.project, 'Europe/Berlin');
				expect(refused(await schedule(i)), i.files.get(i.entry)).toEqual([]);
			}),
			{
				endOnFailure: true,
				numRuns: Number(process.env['MSP_RUNS'] ?? 25),
				...(process.env['FC_SEED'] ? { seed: Number(process.env['FC_SEED']) } : {}),
			},
		);
	}, 600_000);
});
