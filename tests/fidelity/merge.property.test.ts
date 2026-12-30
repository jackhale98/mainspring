// SPDX-License-Identifier: GPL-2.0-or-later
// Merged plans schedule (phase-4.md 13.1; T6 review M2): two sides edit one plan with the edit API
// (src/lib/tjp/merge/sides-testing.ts: one or four intents per side, on different tasks, pairs
// aimed at one task or at adjacent lines, and statements typed at random lines of a body), the workspace merge is clean, and the real engine
// (the built public/engine bundle in Node) schedules the merged text with nothing new:
// - `ok` is true when it is on both sides;
// - no message (error, fatal or warning, as level and id) appears more often than the two edits
//   bring together: count(merged) <= max(0, count(ours) + count(theirs) - count(base)) (phase-4.md
//   26, with its floor; the sync controller, sync/check.ts, counts from the base alone, see
//   phase-4-gate.md). That is what would
//   have caught a value said twice in one block (`attr_overwrite`, review H1). Where both sides
//   made an edit alike, the merge takes it once, so `base` there is the base with those common
//   edits made (src/lib/tjp/merge/common-testing.ts; nightly 2026-12-10: a warning both sides fixed
//   alike was subtracted twice);
// - for statements typed into one block by both sides (typed-testing.ts: weekdays, purge, one-line
//   bodies, `{` on its own line, tasks without ids), the two sides' statements put at the end of
//   the block in either order schedule alike: a clean merge says the edits are independent. That
//   is what would have caught N1 to N4 of review round 3. The same for statements typed into the
//   block kinds of round 4 (blocks-testing.ts: a declaration given a body by both sides, a shift
//   assigned to a resource or an account body, the top level, a task and its supplement).
// What fails is what the merge guarantees (types.ts G1, G2): a message that says a value or a
// declaration was said twice in one block (`GUARANTEED` below) appearing more often than the two
// edits bring together, and typed edits whose two orders schedule differently. Every other new
// message is an interaction across blocks, files or keywords that the merge does not see by design
// (G3: one side's `end` and the other's `depends` on one task, a priority inversion, a runaway):
// it is counted and reported, not failed, because the sync controller (T7) turns it into "needs
// review" before any commit (phase-4.md 26). MERGE_FIDELITY_RUNS
// clean merges (default 100 on push; the nightly job sets 2,000, split over its shards by
// FIDELITY_SHARD), seeded by FIDELITY_SEED.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { bootNodeEngine } from '../../engine/golden/run-wasm.mjs';
import type { ScheduleResult } from '../../src/engine/protocol';
import { mergeWorkspace } from '../../src/lib/sync/merge';
import {
	adjacentSides,
	handSides,
	LOCAL,
	touched,
	twoSides,
	type TwoSides,
} from '../../src/lib/tjp/merge/sides-testing';
import { commonEdits } from '../../src/lib/tjp/merge/common-testing';
import { contextOf, filesOf } from '../../src/lib/tjp/merge/testing';
import { typedSides, type TypedSides } from '../../src/lib/tjp/merge/typed-testing';
import { blockSides } from '../../src/lib/tjp/merge/blocks-testing';
import { REPO } from '../golden/corpus';
import { CONFIG } from './config';

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;

const RUNS = Number(process.env['MERGE_FIDELITY_RUNS'] ?? 100);
/**
 * The messages that mean the merge broke its own guarantee (types.ts G1): one block said a value
 * twice (`attr_overwrite`, one sizing criterion over another, a dependency on one target twice) or
 * declared one thing twice (a macro, a task, a resource, an account). A clean merge that brings one
 * more of these than the two edits did is a wrong merge, whatever else the engine says.
 */
const GUARANTEED = new Set([
	'attr_overwrite',
	'multiple_durations',
	'task_depend_multi',
	'marco_redefinition',
	'task_exists',
	'resource_exists',
	'account_exists',
]);
let engine: Engine;
let revision = 0;
const schedule = (
	files: Readonly<Record<string, string>>,
	entry: string,
	now: string | null,
): ScheduleResult =>
	engine.schedule({
		files,
		entry,
		revision: ++revision,
		options: now ? { now } : {},
	}) as ScheduleResult;

/**
 * The schedule the counts are bounded from: the base with the edits both sides made alike, which
 * the merge takes once (src/lib/tjp/merge/common-testing.ts), or the base itself when they have
 * none, or when the common edits alone change whether the plan schedules (a reference that stops
 * scheduling early would count less and allow more).
 */
function reference(
	base: Readonly<Record<string, string>>,
	a: Readonly<Record<string, string>>,
	b: Readonly<Record<string, string>>,
	entry: string,
	now: string | null,
): ScheduleResult {
	const rb = schedule(base, entry, now);
	const common = commonEdits(base, a, b);
	if (JSON.stringify(Object.entries(common).sort()) === JSON.stringify(Object.entries(base).sort()))
		return rb;
	const rc = schedule(common, entry, now);
	return rc.ok === rb.ok ? rc : rb;
}

const counts = (r: ScheduleResult): Map<string, number> => {
	const out = new Map<string, number>();
	for (const m of r.messages) {
		const k = `${m.level}:${m.id}`;
		out.set(k, (out.get(k) ?? 0) + 1);
	}
	return out;
};

/** What the engine decides from a plan, without source positions (the orders differ in lines). */
const meaning = (r: ScheduleResult): string =>
	JSON.stringify([
		r.ok,
		r.tasks.map((t) => [t.id, t.scenarios]),
		r.resources.map((x) => [x.id, x.scenarios]),
		r.bookings,
		[...counts(r)].sort(),
	]);

/**
 * The sides of case `n`: edits aimed at adjacent lines, statements typed at random lines (often
 * the same task), statements typed into one block by both, and one or four edit-API intents per
 * side on different tasks, in turn.
 */
function sidesOf(seed: number, n: number): TwoSides | TypedSides | null {
	if (n % 6 === 0) return adjacentSides(seed);
	if (n % 6 === 3) return handSides(seed);
	if (n % 6 === 4) return typedSides(seed);
	if (n % 6 === 5) return blockSides(seed);
	const s = twoSides(seed, LOCAL, n % 6 === 1 ? 0 : 3);
	if (!s) return null;
	const ta = touched(s.a.intent);
	const tb = touched(s.b.intent);
	return ta && tb && !ta.some((t) => tb.includes(t)) ? s : null;
}

describe('merged plans schedule (13.1)', () => {
	beforeAll(async () => {
		if (!fs.existsSync(path.join(REPO, 'public/engine/manifest.json'))) {
			throw new Error('public/engine is missing: run npm run build:engine first');
		}
		engine = await bootNodeEngine({ log: () => {} });
	}, 120_000);

	it(`schedules ${RUNS} clean merges with nothing new`, () => {
		// Seeds are drawn until this shard has merged its share of RUNS clean merges (a draw may
		// offer no case, or merge with a conflict, which this property does not schedule).
		const share = Math.ceil(RUNS / CONFIG.shard.count);
		const seeds = fc.sample(fc.noBias(fc.integer({ min: 1, max: 0x7fffffff })), {
			numRuns: RUNS * 8,
			seed: CONFIG.seed + 4242,
		});
		const failures: string[] = [];
		const reviewed: Record<string, number> = {};
		let needsReview = 0;
		let merged = 0;
		let skipped = 0;
		const typed = { clean: 0, conflicted: 0, dependent: 0 };
		seeds.forEach((seed, n) => {
			if (merged >= share || n % CONFIG.shard.count !== CONFIG.shard.index) return;
			const s = sidesOf(seed, n);
			if (!s) {
				skipped++;
				return;
			}
			const { p } = s;
			const m = mergeWorkspace(
				filesOf(p.files),
				filesOf(s.a.files),
				filesOf(s.b.files),
				contextOf(p.entry, s.a.files),
			);
			const t = 'orders' in s ? s : null;
			const orders = t?.orders ?? null;
			if (m.conflicts.length > 0) {
				if (orders) typed.conflicted++;
				skipped++;
				return;
			}
			merged++;
			const [rb, ra, rt, rm] = [
				reference(p.files, s.a.files, s.b.files, p.entry, p.c.now),
				...[s.a.files, s.b.files, Object.fromEntries(m.files)].map((f) =>
					schedule(f, p.entry, p.c.now),
				),
			] as [ScheduleResult, ScheduleResult, ScheduleResult, ScheduleResult];
			const [cb, ca, ct, cm] = [rb, ra, rt, rm].map(counts) as [
				Map<string, number>,
				Map<string, number>,
				Map<string, number>,
				Map<string, number>,
			];
			const bad: string[] = [];
			let review = false;
			for (const [k, n2] of cm) {
				const allowed = Math.max(0, (ca.get(k) ?? 0) + (ct.get(k) ?? 0) - (cb.get(k) ?? 0));
				if (n2 <= allowed) continue;
				if (GUARANTEED.has(k.split(':')[1] ?? '')) bad.push(`${k} ${n2} > ${allowed}`);
				else {
					// G3: an interaction the merge does not see; sync says "needs review".
					reviewed[k] = (reviewed[k] ?? 0) + 1;
					review = true;
				}
			}
			// A plan that stops scheduling with nothing new to say why would be a wrong merge.
			if (ra.ok && rt.ok && !rm.ok && !review && bad.length === 0) bad.push('ok went false');
			if (review) needsReview++;
			if (orders) {
				typed.clean++;
				const [x, y] = orders.map((o) => meaning(schedule(o, p.entry, p.c.now)));
				if (x !== y) {
					typed.dependent++;
					bad.push(`merged clean, but the two orders schedule differently: ${t?.what ?? ''}`);
				}
			}
			if (bad.length > 0) {
				failures.push(
					`${p.name} seed ${seed}: ${JSON.stringify(s.a.intent)} / ${JSON.stringify(s.b.intent)}: ${bad.join('; ')}`,
				);
			}
		});
		console.info(
			`merged plans schedule: ${merged} clean merges scheduled, ${skipped} skipped (no case, or a conflict); needs review (G3, counted) ${needsReview}: ${JSON.stringify(reviewed)}; typed into one block: ${JSON.stringify(typed)}`,
		);
		expect(failures).toEqual([]);
		expect(merged).toBe(share);
	}, 3_600_000);
});
