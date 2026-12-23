// SPDX-License-Identifier: GPL-2.0-or-later
// Edits per scenario against the wasm engine (phase-5.md 5.4), booted in Node by run-wasm.mjs:
// - what is written gives no message, plans the scenario as asked and leaves the baseline as it was;
//   what is refused, written by hand, is an error or plans no work (task-attrs-scenario-testing.ts);
// - a scenario added leaves the ones there were as they were, also with recorded work; one refused
//   below the tracking scenario would have changed its parent;
// - work recorded in a scenario leaves the top one as it was, without a `trackingscenario` too.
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
import './scenarios';
import { EDITED, REFUSED, anyEdits, change, planOf } from './task-attrs-scenario-testing';
import { setup, textsAfter } from './testing';
import type { EditIntent } from './types';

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
/** Without the warning that nobody was free by chance: a plain edit of the same task gives it too. */
const wrong = (r: ScheduleResult): string[] =>
	said(r).filter((id) => id !== 'allocate_no_assigned');

/** Everything a scenario has: dates, people and booked time of every task. */
const of = (r: ScheduleResult, scenario: string): unknown => [
	r.tasks.map((t) => [t.id, t.scenarios[scenario]]),
	r.bookings.filter((b) => b.scenario === scenario),
];

const starts = (r: ScheduleResult, scenario: string): unknown =>
	r.tasks.map((t) => [t.id, t.scenarios[scenario]?.start, t.scenarios[scenario]?.end]);

/** `a` in a scenario: first day, last day, hours booked. */
function brief(r: ScheduleResult, scenario: string): string {
	const s = r.tasks.find((t) => t.id === 'a')?.scenarios[scenario];
	const t0 = Date.parse(r.project?.start ?? '');
	const day = (m: number | null | undefined): string =>
		m == null ? '-' : new Date(t0 + m * 60_000).toISOString().slice(5, 10);
	const minutes = r.bookings
		.filter((b) => b.task === 'a' && b.scenario === scenario)
		.flatMap((b) => b.intervals)
		.reduce((n, [from, to]) => n + to - from, 0);
	return `${day(s?.start)} ${day(s?.end)} ${minutes / 60}`;
}

function edited(text: string, intent: EditIntent): string {
	const s = setup(text);
	return textsAfter(s.snap, applyIntent(s.snap, s.index, intent))['plan.tjp'] as string;
}

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('scenarios on the engine', () => {
	it.each(EDITED.map((c) => [`${c.body} + ${c.change}`, c] as const))('%s', async (_n, c) => {
		const [before, after] = [await schedule(planOf(c.body)), await schedule(planOf(c.after))];
		expect(said(after)).toEqual([]);
		expect(brief(after, 'actual')).toBe(c.actual);
		if (/^\w+:/.test(c.change)) expect(of(after, 'plan')).toEqual(of(before, 'plan'));
		// A plain edit keeps what the scenario has.
		else expect(of(after, 'actual')).toEqual(of(before, 'actual'));
	});

	it.each(REFUSED.map((c) => [`${c.body} + ${c.change}`, c] as const))(
		'refused, with reason: %s',
		async (_n, c) => {
			const r = await schedule(planOf(c.written));
			if (c.says) expect(said(r)).toContain(c.says);
			else {
				expect(said(r)).toEqual([]);
				expect(brief(r, 'actual')).toMatch(/ 0$/);
			}
		},
	);

	it('a prefixed size before a plain one would cost the baseline its size', async () => {
		const r = await schedule(planOf('actual:effort 4d | effort 2d | allocate r'));
		expect(said(r)).toEqual(expect.arrayContaining(['attr_overwrite', 'task_underspecified']));
	});

	it('any edit of any task: no message is new, and no other scenario above changes', async () => {
		let edits = 0;
		await fc.assert(
			fc.asyncProperty(anyEdits, async ({ body, changes }) => {
				let text = planOf(body);
				let was = await schedule(text);
				// A plan TaskJuggler complains about already proves nothing.
				if (said(was).length > 0) return;
				for (const c of changes) {
					const s = setup(text);
					const r = applyIntent(s.snap, s.index, change(c));
					if (r.status !== 'edit') continue;
					text = textsAfter(s.snap, r)['plan.tjp'] as string;
					const now = await schedule(text);
					const [scenario] = /^\w+(?=:)/.exec(c) ?? [];
					// Plain edits of a plan with a `period`, or of an effort without people, are as they were.
					if (!scenario) {
						if (wrong(now).length > 0) return;
					} else {
						edits++;
						expect(wrong(now), text).toEqual([]);
						// Three days are planned, unless the size did not count in the scenario before either.
						if (c.endsWith('effort 3d') && !brief(was, scenario).endsWith(' 0'))
							expect(brief(now, scenario), text).toMatch(/ 24$/);
						expect(of(now, 'plan'), text).toEqual(of(was, 'plan'));
						if (scenario === 'late') expect(of(now, 'actual'), text).toEqual(of(was, 'actual'));
					}
					was = now;
				}
			}),
			{
				numRuns: Number(process.env['TJP_EDIT_ENGINE_RUNS'] ?? 60),
				...(process.env['FC_SEED'] ? { seed: Number(process.env['FC_SEED']) } : {}),
			},
		);
		expect(edits).toBeGreaterThan(5);
	}, 600_000);

	describe('addScenario', () => {
		const NESTED = '  scenario plan "Plan" { scenario actual "Actual" { scenario late "Late" } }\n';
		const WORK = 'effort 5d | allocate r | booking r 2026-01-05 +2d { sloppy 2 } | priority 600';
		const plan = (header: string): string => planOf(WORK).replace(NESTED, header);
		const add = (id: string, parent: string): EditIntent => ({
			type: 'addScenario',
			id,
			name: 'New',
			parent,
		});
		it.each([
			['none', '', 'plan'],
			['none, and work tracked', '  trackingscenario plan\n', 'plan'],
			['one', '  scenario plan "Plan"\n', 'plan'],
			['some, below the last', NESTED, 'late'],
			['tracked, beside', `${NESTED}  trackingscenario actual\n`, 'plan'],
		])('to a plan with %s', async (_n, header, parent) => {
			const before = await schedule(plan(header));
			const after = await schedule(edited(plan(header), add('fresh', parent)));
			expect(said(after)).toEqual(said(before));
			for (const s of before.project?.scenarios ?? [])
				expect(of(after, s.id), s.id).toEqual(of(before, s.id));
			// It starts where its parent is, with the work recorded there.
			expect(brief(after, 'fresh')).toBe(brief(after, parent));
			expect(starts(after, 'fresh')).toEqual(starts(after, parent));
		});

		it('below one that takes its work from the tracking scenario: its dates would change', async () => {
			const header =
				'  scenario plan "Plan" { scenario actual "Actual" }\n  trackingscenario plan\n';
			const text = plan(header);
			const s = setup(text);
			expect(applyIntent(s.snap, s.index, add('fresh', 'actual'))).toMatchObject({
				reason: 'inherits-bookings',
			});
			const by = text.replace('actual "Actual"', 'actual "Actual" { scenario fresh "New" }');
			expect(of(await schedule(by), 'actual')).not.toEqual(of(await schedule(text), 'actual'));
		});
	});

	describe('addBooking in a scenario, without a trackingscenario', () => {
		const add: EditIntent = {
			type: 'addBooking',
			task: 'a',
			resource: 'r',
			start: '2026-01-07',
			end: '2026-01-09',
			scenario: 'actual',
		};
		it.each([
			['no work in the top one', '', '01-07 01-16 40'],
			['other days in the top one', ' | booking r 2026-01-05 +1d { sloppy 2 }', '01-07 01-16 40'],
			['the same days there', ' | booking r 2026-01-07 +2d { sloppy 2 }', '01-07 01-16 40'],
			[
				'days in both',
				' | booking r 2026-01-05 +1d { sloppy 2 } | actual:booking r 2026-01-05 +1d { sloppy 2 }',
				'01-05 01-15 40',
			],
		])('%s: the top one stays as it was', async (_n, work, actual) => {
			const text = planOf(
				`effort 5d | allocate r${work}`,
				'task b "B" { effort 3d allocate r depends !a }\n',
			);
			const before = await schedule(text);
			const written = edited(text, add);
			expect(written).toContain('  actual:booking r 2026-01-07 - 2026-01-09 { sloppy 2 }');
			const after = await schedule(written);
			expect(said(after)).toEqual([]);
			expect(of(after, 'plan')).toEqual(of(before, 'plan'));
			expect(brief(after, 'actual')).toBe(actual);
		});
	});
});
