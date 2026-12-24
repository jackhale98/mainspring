// SPDX-License-Identifier: GPL-2.0-or-later
// Result schema v5's two keys, `journal` and `costs` (phase-5.md, releases 9 to 11; ADR-0029, ADR-0030), on
// every way the built engine makes a result: a full run, a fast run from the kept parse (ADR-0010) and a run
// after other plans in one engine give the same; a plan without notes or `balance` has neither key; and both
// follow the rules src/engine/protocol.ts states when a run fails. What the values are is checked against
// native TaskJuggler: the goldens (parity) and costs.native.test.ts. The cached results
// (src/lib/storage/schedule-cache.engine.test.ts) run every golden plan, those with both keys included.
// Opt-in with ENGINE_V5=1 (CI's engine job); a missing engine then fails instead of skipping.
import { beforeAll, describe, expect, it } from 'vitest';
import { bootNodeEngine } from '../../engine/golden/run-wasm.mjs';
import type { ScheduleRequest, ScheduleResult } from '../../src/engine/protocol';
import { createWorkspace } from '../../src/lib/workspace/workspace';
import { loadCorpus, planRequest } from '../golden/corpus';
import { canonicalResult, eligibleSites, indexOf, newValue, rewrite, Rng } from './fast-path-cases';

const ON = process.env['ENGINE_V5'] === '1';
type Request = Omit<ScheduleRequest, 'revision'>;

const PLANS = [
	'syn-29-status-notes',
	'syn-30-frozen-changed',
	'syn-31-costs-accounts',
	// Upstream plans that have a journal or a `balance` of their own.
	'upstream-tutorial',
	'upstream-template',
];
const NOW = '2026-01-07T00:00:00Z';
const plan = (header: string, body: string, now = '2026-01-07'): Request => ({
	entry: 'p.tjp',
	files: {
		'p.tjp': `project p "P" 2026-01-05 - 2026-03-01 { now ${now} ${header} }
account c "C"
account r "R"
balance c r
resource a "A" { rate 100 }
${body}`,
	},
});

// Many engine runs in each test: the default of 5 s is too short on a busy machine.
describe.skipIf(!ON)('journal and costs on every path of the engine', { timeout: 120_000 }, () => {
	let engine: { schedule(r: ScheduleRequest): ScheduleResult };
	let revision = 0;
	const run = (r: Request): ScheduleResult => engine.schedule({ ...r, revision: ++revision });
	const golden = (id: string): Request => {
		const c = loadCorpus().find((x) => x.plan.id === id);
		if (!c) throw new Error(`no plan ${id}`);
		const { revision: _r, ...request } = planRequest(c.plan, c.golden, 0);
		return request;
	};

	beforeAll(async () => {
		engine = (await bootNodeEngine({ log: () => {} })) as unknown as typeof engine;
	}, 120_000);

	// The template has no line a fast run may rewrite.
	it.each(PLANS.filter((id) => id !== 'upstream-template'))('%s: a fast run gives what a full run gives', (id) => {
		const request = golden(id);
		const base = run({ ...request, retain: true });
		const kept = revision;
		const ws = createWorkspace({ entry: request.entry, files: request.files });
		const index = indexOf(ws);
		const rng = new Rng(20261224);
		let fast = 0;
		for (const site of eligibleSites(ws, index).slice(0, 8)) {
			const r = rewrite(ws, index, site, newValue(site, rng));
			if (!r) continue;
			const quick = run({ ...request, files: r.files, fast: { base: kept, edits: [r.edit] } });
			const full = run({ ...request, files: r.files });
			expect(canonicalResult(quick), r.edit.value).toBe(canonicalResult(full));
			expect(quick.journal === undefined).toBe(base.journal === undefined);
			expect(quick.costs === undefined).toBe(base.costs === undefined);
			if (quick.timings.path === 'fast') fast++;
		}
		expect(fast).toBeGreaterThan(0);
	});

	it('gives the same after other plans in the same engine', () => {
		const once = PLANS.map((id) => canonicalResult(run(golden(id))));
		const again = [...PLANS].reverse().map((id) => canonicalResult(run(golden(id))));
		expect(again.reverse()).toEqual(once);
	});

	it('has neither key for a plan without them', () => {
		const r = run({
			entry: 'p.tjp',
			files: {
				'p.tjp':
					'project p "P" 2026-01-05 - 2026-03-01\naccount c "C"\naccount r "R"\nresource a "A" { rate 100 }\n' +
					'task t "T" { chargeset c effort 1d allocate a }\n' +
					// A report's own `balance` is the report's.
					'taskreport x "x" { formats csv balance c r }\n',
			},
			options: { now: NOW },
		});
		expect(r.ok).toBe(true);
		expect(r).not.toHaveProperty('journal');
		expect(r).not.toHaveProperty('costs');
	});

	it('has both after a run that stopped while scheduling, neither after one that did not parse', () => {
		const note = 'journalentry 2026-01-06 "Stuck" { alert red }';
		const stopped = run(plan('', `task t "T" { chargeset c charge 5 onend effort 90d allocate a ${note} }`));
		expect(stopped.ok).toBe(false);
		expect(stopped.journal?.alerts).toEqual({ t: 'red' });
		// Booked until the project ends, without the charge: the task has no end.
		expect(stopped.costs?.scenarios['plan']?.tasks['t']?.cost).toEqual({ total: 4000, toDate: 200 });
		const broken = run(plan(note, 'task t "T" { @ }'));
		expect(broken.ok).toBe(false);
		expect(broken).not.toHaveProperty('journal');
		expect(broken).not.toHaveProperty('costs');
	});

	it('survives a note whose level the header then takes away', () => {
		const r = run(
			plan(
				'journalentry 2026-01-06 "First" { alert red } alertlevels ok "OK" "#0A0", bad "Bad" "#A00"',
				'task t "T" { chargeset c effort 1d allocate a }',
			),
		);
		expect(r.ok).toBe(true);
		expect(r.journal?.entries.map((e) => e.alert)).toEqual(['bad']);
	});

	it('leaves `costs` out, not a broken result, when amounts are no numbers', () => {
		const r = run(plan('dailyworkinghours 0.0', 'task t "T" { chargeset c duration 5d allocate a }'));
		expect(r.ok).toBe(true);
		expect(r).not.toHaveProperty('costs');
	});

	// The amounts and levels here are what native TaskJuggler reports for these plans.
	it('takes a level from a note after `now`, up to the end of the project', () => {
		const note = 'journalentry 2026-02-10 "Later" { alert yellow }';
		const r = run(plan('', `task later "Later" { milestone start 2026-01-20 ${note} }`));
		expect(r.journal?.alerts).toEqual({ later: 'yellow' });
	});

	it('counts an adopted task in both of its groups', () => {
		const body = `task lib "Lib" {
 task x "X" { chargeset c effort 2d allocate a journalentry 2026-01-06 "Stuck" { alert red } }
}
task use "Use" { adopt lib.x }`;
		const r = run(plan('', body));
		expect(r.journal?.alerts).toEqual({ lib: 'red', 'lib.x': 'red', use: 'red' });
		const tasks = r.costs?.scenarios['plan']?.tasks;
		for (const id of ['lib', 'lib.x', 'use']) expect(tasks?.[id]?.cost.total, id).toBe(200);
	});

	it('leaves the slot that begins at `now` out of what is to date', () => {
		const task = 'task t "T" { chargeset c start 2026-01-06 effort 2h allocate a }';
		const r = run(plan('', task, '2026-01-06-10:00'));
		expect(r.costs?.scenarios['plan']?.tasks['t']?.cost).toEqual({ total: 25, toDate: 12.5 });
	});

	it('keeps the result and the message when a task with a daily charge ends before it starts', () => {
		const typo = run(plan('', 'task t "T" { chargeset c start 2026-01-20 end 2026-01-13 charge 5 perday }'));
		const booked = run(
			plan(
				'',
				'task t "T" { chargeset c start 2026-01-20 effort 1d allocate a charge 5 perday charge 7 onstart booking a 2026-01-06-09:00 +8h }',
			),
		);
		for (const r of [typo, booked]) {
			expect(r.ok).toBe(false);
			expect(r.messages.map((m) => m.id)).toContain('start_after_end');
		}
		// The daily charge is left out; the work and the other charge count.
		expect(typo.costs?.scenarios['plan']?.tasks).toEqual({});
		expect(booked.costs?.scenarios['plan']?.tasks['t']?.cost.total).toBe(107);
	});

	it('keeps the schedule when such dates are only in a scenario that is not active', () => {
		const r = run(
			plan(
				'scenario plan "Plan" { active no scenario slow "Slow" { active yes } }',
				'task t "T" { chargeset c start 2026-01-20 end 2026-01-13 slow:start 2026-01-12 charge 5 perday }',
			),
		);
		expect(r.ok).toBe(true);
		expect(r.costs?.scenarios['slow']?.tasks).toEqual({});
	});

	it('counts everything as to date once `now` is at or after the end', () => {
		for (const now of ['2026-03-01', '2027-01-01']) {
			const r = run({
				entry: 'p.tjp',
				files: {
					'p.tjp': `project p "P" 2026-01-05 - 2026-03-01 { now ${now} }
account c "C"
account r "R" { credits 2026-02-28-23:00 "Last hour" 7 }
balance c r
task t "T" { chargeset c charge 10 onstart end 2026-03-01 }`,
				},
			});
			const s = r.costs?.scenarios['plan'];
			expect(s?.accounts['r']).toEqual({ total: 7, toDate: 7, byMonth: [0, 7] });
			expect(s?.tasks['t']?.cost.toDate).toBe(s?.tasks['t']?.cost.total);
		}
	});
});
