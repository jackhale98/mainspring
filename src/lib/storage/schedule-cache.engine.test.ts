// SPDX-License-Identifier: GPL-2.0-or-later
// A5 of the last-schedule cache (ADR-0015 #6; phase-4.md 35.3): for every golden plan, the engine's
// result written through the cache's own writer (`keep`, structured clone into IndexedDB) and read
// back through `lookup` deep-equals a fresh engine run of the same request, apart from `revision`
// and `timings`: both on a worker that has not seen the plan's text (a second engine) and on the
// warmed one that made the result (the same text again, at once). Every run has the same
// `options.now` (the golden's, or a fixed hour for a plan with none), so the clock is out of it.
// The wasm engine is booted in Node (engine/golden/run-wasm.mjs), IndexedDB is fake-indexeddb.
// Needs the built engine (npm run build:engine); skipped without it, except with
// SCHEDULE_CACHE_ENGINE=1, where a missing engine fails.
import fs from 'node:fs';
import path from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../engine/golden/run-wasm.mjs';
import { REPO } from '../../../tests/golden/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../engine/protocol';
import type { NodeEngine } from '../../engine/runtime';
import type { RunnerState, RunRecord, ScheduleRunner } from '../workspace/run-types';
import { createWorkspace, scheduleRequestOf } from '../workspace/workspace';
import { createScheduleCache, WRITE_DELAY_MS, type CacheKey } from './schedule-cache';

const ENGINE = path.join(REPO, 'public/engine/manifest.json');
const REQUIRED = process.env['SCHEDULE_CACHE_ENGINE'] === '1';
/** For a plan with no `now` of its own: any fixed hour, the same for every run. */
const FIXED_NOW = '2026-01-05T09:00:00Z';

interface Golden {
	entry: string;
	files: string[];
	options: { now: string | null };
}

const corpus = (fs.existsSync(ENGINE) || REQUIRED ? loadCorpus() : []) as Array<{
	plan: { id: string; root: string };
	golden: Golden;
}>;

/** What A5 compares: everything but the revision and the timings. */
function compared(r: ScheduleResult): Omit<ScheduleResult, 'revision' | 'timings'> {
	const { revision: _r, timings: _t, ...rest } = r;
	return rest;
}

/** Just enough of a runner for the writer: one state, the engine's record of `result`. */
function runnerOf(result: ScheduleResult, sentAt: number, roundTripMs: number): ScheduleRunner {
	const latest = {
		revision: result.revision,
		workspaceVersion: 0,
		result,
		latest: true,
		timings: {
			engine: result.timings,
			roundTripMs,
			processMs: 0,
			longestTaskMs: 0,
			shownMs: 0,
			sentAt,
		},
	} as unknown as RunRecord;
	const state = { pending: false, latest } as RunnerState;
	return {
		state,
		subscribe: (l: (s: RunnerState) => void) => {
			l(state);
			return () => undefined;
		},
	} as unknown as ScheduleRunner;
}

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))(
	'a cached result is the engine result of its request (A5)',
	() => {
		let warm: NodeEngine;
		let fresh: NodeEngine;
		let revision = 0;
		const cache = createScheduleCache({
			factory: new IDBFactory(),
			identity: { build: 'engine-test', host: 'node' },
			estimate: () => Promise.resolve({ usage: 0, quota: 1e12 }),
			maxEntries: 1000,
		});

		beforeAll(async () => {
			[warm, fresh] = await Promise.all([
				bootNodeEngine({ log: () => {} }),
				bootNodeEngine({ log: () => {} }),
			]);
		}, 300_000);

		afterAll(() => vi.useRealTimers());

		it('covers the whole golden corpus', () => {
			expect(corpus.length).toBeGreaterThanOrEqual(70);
		});

		it.each(corpus.map((c) => [c.plan.id, c] as const))(
			'%s',
			async (id, c) => {
				const seed = planRequest(c.plan, c.golden, 0) as ScheduleRequest;
				const ws = createWorkspace({ entry: seed.entry, files: seed.files });
				const options = { now: c.golden.options.now ?? FIXED_NOW };
				// What the app sends: the workspace's text, which the cache hashes too.
				const request = (): ScheduleRequest => ({
					...scheduleRequestOf(ws, ++revision),
					options,
				});

				const sentAt = Date.now();
				const t0 = performance.now();
				const made = warm.schedule(request());
				const roundTripMs = performance.now() - t0;

				// Written by the cache's own writer: 2 s after the record, in an idle task.
				vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
				const key = `sample:${id}` as CacheKey;
				const stop = cache.keep(key, ws, runnerOf(made, sentAt, roundTripMs));
				vi.advanceTimersByTime(WRITE_DELAY_MS + 1);
				vi.useRealTimers();
				let back: ScheduleResult | null = null;
				for (let i = 0; i < 200 && !back; i++) {
					back = await cache.lookup(key, scheduleRequestOf(ws, ++revision));
					if (!back) await new Promise((r) => setTimeout(r, 10));
				}
				stop();
				expect(back, 'read back').not.toBeNull();
				// Not the same object: it went through IndexedDB.
				expect(back).not.toBe(made);

				const again = warm.schedule(request());
				const first = fresh.schedule(request());
				const got = compared(back!);
				expect(got).toStrictEqual(compared(again));
				expect(got).toStrictEqual(compared(first));
			},
			120_000,
		);
	},
);
