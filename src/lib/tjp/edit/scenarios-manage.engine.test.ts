// SPDX-License-Identifier: GPL-2.0-or-later
// deleteScenario against the wasm engine (ADR-0026 #6), booted in Node by run-wasm.mjs. What it gives has no
// new message, and every other scenario has the dates, people and booked time it had:
// - each scenario of the golden plans, and one added to them, edited at random and deleted again;
// - a task with random statements for three scenarios in any order;
// - what is refused, taken out by hand, would have changed another scenario or been an error.
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../engine/protocol';
import { applyIntent } from './apply';
import './bookings';
import './scenarios-manage';
import { anyEdits, planOf } from './task-attrs-scenario-testing';
import { setup, textsAfter } from './testing';
import type { EditIntent, TaskAttr } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
vi.setConfig({ testTimeout: 300_000 });

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
type Files = Record<string, string>;
let revision = 0;
let booted: Promise<Engine> | null = null;
const GOLDEN = (loadCorpus() as Array<{ plan: { root: string }; golden: never }>)
	.map((c): ScheduleRequest => planRequest(c.plan, c.golden, 0) as ScheduleRequest)
	.filter((r) => Object.values(r.files).join('').length < 60_000);
const [blank] = GOLDEN;

async function schedule(req: Pick<ScheduleRequest, 'entry' | 'files'>): Promise<ScheduleResult> {
	const engine = await (booted ??= bootNodeEngine({ log: () => {} }));
	return engine.schedule({ ...(blank as ScheduleRequest), ...req, revision: ++revision });
}
const scheduleText = (text: string): Promise<ScheduleResult> =>
	schedule({ entry: 'plan.tjp', files: { 'plan.tjp': text } });

/** Everything a scenario has: dates, people and booked time of every task. */
const of = (r: ScheduleResult, scenario: string): unknown => [
	r.tasks.map((t) => [t.id, t.scenarios[scenario]]),
	r.resources.map((x) => [x.id, x.scenarios[scenario]]),
	r.bookings.filter((b) => b.scenario === scenario),
];
const ids = (r: ScheduleResult): string[] => r.project?.scenarios.map((s) => s.id) ?? [];
/** The messages about the plan and the other scenarios. */
const said = (r: ScheduleResult, not: string): string[] =>
	r.messages
		.filter((m) => m.scenario !== not)
		.map((m) => m.id)
		.sort();
const failed = (r: ScheduleResult): boolean =>
	r.messages.some((m) => m.level === 'error' || m.level === 'fatal');

/** `now` has all of `was` but the scenario `id`. */
function same(was: ScheduleResult, now: ScheduleResult, id: string, text: string): void {
	expect(ids(now), text).toEqual(ids(was).filter((x) => x !== id));
	expect(
		said(now, id).filter((x) => !said(was, id).includes(x)),
		text,
	).toEqual([]);
	for (const s of ids(now)) expect(of(now, s), `${s}\n${text}`).toEqual(of(was, s));
}

const del = (id: string): EditIntent => ({ type: 'deleteScenario', id });
function run(files: Files, intent: EditIntent, entry = 'plan.tjp') {
	const s = setup(files, {}, entry);
	const r = applyIntent(s.snap, s.index, intent);
	return { s, r, files: r.status === 'edit' ? textsAfter(s.snap, r) : null };
}

const seed = process.env['FC_SEED'] ? { seed: Number(process.env['FC_SEED']) } : {};
const VALUES: ReadonlyArray<readonly [TaskAttr, string]> = [
	['effort', '3d'],
	['length', '2d'],
	['duration', '4d'],
	['complete', '40'],
	['priority', '700'],
	['start', '2026-01-20'],
];

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('deleteScenario on the engine', () => {
	it('each scenario of the golden plans: the others stay as they were', async () => {
		const done: string[] = [];
		for (const { entry, files } of GOLDEN) {
			const { index } = setup(files as Files, {}, entry);
			if (index.scenarios.length < 2) continue;
			const was = await schedule({ entry, files });
			for (const { id } of index.scenarios) {
				const r = run(files as Files, del(id), entry);
				if (!r.files) continue;
				const now = await schedule({ entry, files: r.files });
				if (was.project) same(was, now, id, r.files[entry] ?? '');
				else expect(failed(now) && !failed(was)).toBe(false);
				done.push(`${index.project?.id} ${id}`);
			}
		}
		expect(done.length, done.join()).toBeGreaterThan(4);
	});

	it('one added to a golden plan, edited and deleted: the plan has its dates again', async () => {
		const seen = { edits: 0, plans: new Set<string>() };
		const plans = GOLDEN.filter((r) => Object.values(r.files).join('').length < 8000);
		await fc.assert(
			fc.asyncProperty(
				fc.nat(plans.length - 1),
				fc.nat(),
				fc.array(fc.tuple(fc.nat(), fc.constantFrom(...VALUES)), { minLength: 1, maxLength: 5 }),
				async (at, up, edits) => {
					const { entry, files } = plans[at] as ScheduleRequest;
					const { index } = setup(files as Files, {}, entry);
					const all = index.scenarios.map((s) => s.id);
					const tasks = [...index.tasks.keys()];
					const parent = all[up % Math.max(1, all.length)] ?? 'plan';
					const add: EditIntent = { type: 'addScenario', id: 'fresh', name: 'Fresh', parent };
					const added = run(files as Files, add, entry).files;
					if (!added) return;
					let now: Files = added;
					for (const [n, [attr, value]] of edits) {
						const task = tasks[n % tasks.length] ?? '';
						const set: EditIntent = { type: 'setAttr', task, attr, value, scenario: 'fresh' };
						const next: Files | null = run(now, set, entry).files;
						if (!next) continue;
						now = next;
						seen.edits++;
					}
					const gone = run(now, del('fresh'), entry);
					if (!gone.files) return;
					const was = await schedule({ entry, files });
					if (!was.project) return;
					const [edited, then] = [
						await schedule({ entry, files: now }),
						await schedule({ entry, files: gone.files }),
					];
					same(was, then, 'fresh', gone.files[entry] ?? '');
					if (!failed(edited)) same(edited, then, 'fresh', now[entry] ?? '');
					seen.plans.add(index.project?.id ?? '');
				},
			),
			{ numRuns: Number(process.env['TJP_EDIT_ENGINE_RUNS'] ?? 40), ...seed },
		);
		expect(seen.edits).toBeGreaterThan(20);
		expect(seen.plans.size).toBeGreaterThan(5);
	});

	it('values of three scenarios in any order: the other two stay as they were', async () => {
		const seen = { edit: 0, order: 0, moved: 0 };
		await fc.assert(
			fc.asyncProperty(anyEdits, async ({ body }) => {
				const text = planOf(body);
				const was = await scheduleText(text);
				if (!was.project || failed(was)) return;
				const r = run({ 'plan.tjp': text }, del('late'));
				if (r.files) {
					seen.edit++;
					const now = await scheduleText(r.files['plan.tjp'] ?? '');
					expect(failed(now), body).toBe(false);
					same(was, now, 'late', body);
					return;
				}
				expect(r.r).toMatchObject({ reason: 'reading-order' });
				seen.order++;
				// By hand.
				const without = body
					.split(' | ')
					.filter((x) => !x.startsWith('late:'))
					.join(' | ');
				const now = await scheduleText(planOf(without).replace('{ scenario late "Late" }', ''));
				if (
					['plan', 'actual'].some((s) => JSON.stringify(of(now, s)) !== JSON.stringify(of(was, s)))
				)
					seen.moved++;
			}),
			{ numRuns: Number(process.env['TJP_EDIT_ENGINE_RUNS'] ?? 120), ...seed },
		);
		expect(seen.edit).toBeGreaterThan(10);
		// What is refused would have moved something, but for the odd plan where it happens not to show;
		// a run has only a few of these, too few to count when there are less than four.
		if (seen.order >= 4) expect(seen.moved).toBeGreaterThanOrEqual(Math.floor(seen.order / 2));
	});

	it('refused, with reason: a value read before the plan its own', async () => {
		const body = (late: string): string =>
			planOf(`scheduling alap | ${late}start 2026-01-07 | effort 2d | allocate r`);
		const text = body('late:start 2026-01-13 | ');
		expect(run({ 'plan.tjp': text }, del('late')).r).toMatchObject({ reason: 'reading-order' });
		const [was, now] = [await scheduleText(text), await scheduleText(body(''))];
		expect(failed(was) || failed(now)).toBe(false);
		expect(of(now, 'plan')).not.toEqual(of(was, 'plan'));
	});

	it('refused, with reason: the last one below a scenario the tracking one is above', async () => {
		const text = planOf('effort 5d | allocate r | booking r 2026-01-05 +2d { sloppy 2 }').replace(
			'  now',
			'  trackingscenario plan\n  now',
		);
		expect(run({ 'plan.tjp': text }, del('late')).r).toMatchObject({ reason: 'inherits-bookings' });
		const by = text.replace(' { scenario late "Late" }', '');
		const [was, now] = [await scheduleText(text), await scheduleText(by)];
		expect(failed(was) || failed(now)).toBe(false);
		expect(of(now, 'actual')).not.toEqual(of(was, 'actual'));
	});

	it('refused, with reason: a scenario something names', async () => {
		const plan = planOf('effort 2d | allocate r');
		const without = plan.replace(' { scenario late "Late" }', '');
		for (const use of [
			'task b "B" { duration 1d late:duration 2d }',
			'taskreport "x" { scenarios late }',
			'taskreport "x" { hidetask late.end > 2026-02-01 }',
			'taskreport "x" { sorttasks late.start.up }',
			'icalreport "x" { scenario late }',
		]) {
			expect(failed(await scheduleText(`${plan}${use}\n`)), use).toBe(false);
			expect(failed(await scheduleText(`${without}${use}\n`)), use).toBe(true);
			const r = run({ 'plan.tjp': `${plan}${use}\n` }, del('late'));
			if (r.files) expect(failed(await scheduleText(r.files['plan.tjp'] ?? ''))).toBe(false);
			else expect(r.r).toMatchObject({ reason: 'unfixable-reference' });
		}
	});
});
