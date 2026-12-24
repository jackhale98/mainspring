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
const plan = (header: string, body: string): Request => ({
	entry: 'p.tjp',
	files: {
		'p.tjp': `project p "P" 2026-01-05 - 2026-03-01 { now 2026-01-07 ${header} }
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
