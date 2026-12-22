// SPDX-License-Identifier: GPL-2.0-or-later
// `extend` through one engine (engine/bridge/wasm/tj_parser_cache.rb): plans that declare different
// custom attributes, none, or use one they do not declare, run in several orders, each give what an
// engine of their own gives, so no plan's attributes reach another. And such a plan's runs cost
// about what they cost without `extend` (phase-5.md, release 3, criterion 3: at most 10 % more;
// the limit here is wider, since CI machines vary: a rebuild of the tables adds 35 % and more).
// Nor do they reach a golden plan, or leave memory behind: WebAssembly memory never shrinks, and one
// jump out of a C block per state left 390 KB a run (tj_wasm_jumps.rb).
// The tables themselves are compared by the developer tool parser-tables-check.rb. Opt-in with
// ENGINE_EXTEND=1 (CI's engine job); a missing engine then fails instead of skipping.
import { describe, expect, it } from 'vitest';
import { bootNodeEngine, compareWithGolden, loadCorpus, planRequest } from '../../engine/golden/run-wasm.mjs';

const ON = process.env['ENGINE_EXTEND'] === '1';
const NOW = '2026-01-05T09:00:00Z';

const plan = (header: string, task: string, person = '', tasks = 1): string =>
	[
		`project p "P" 2026-01-05 +6m {\n  timezone "UTC"\n${header}\n}`,
		`resource r "R" { ${person} }`,
		...Array.from({ length: tasks }, (_, i) => `task t${i} "T" { effort 2h allocate r ${i ? '' : task} }`),
	].join('\n');

const LINK = 'Issue "https://github.com/a/b/issues/12" { label "#12" }';
const PLANS: Record<string, string> = {
	none: plan('', ''),
	linked: plan('extend task { reference Issue "Issue" }', LINK),
	undeclared: plan('', LINK),
	otherType: plan('extend task { text Issue "Issue" }', 'Issue "twelve"'),
	wrongForm: plan('extend task { text Issue "Issue" }', LINK),
	person: plan('extend resource { text GitHub "GitHub" }', '', 'GitHub "ana-dev"'),
	wrongOwner: plan('extend resource { reference Issue "Issue" }', LINK),
	both: plan(
		'extend task { reference Issue "Issue" }\nextend resource { text GitHub "GitHub" }\nextend task { number Score "Score" { scenariospecific } date Due "Due" { inherit } }',
		`${LINK} Score 3 Due 2026-02-01`,
		'GitHub "ana-dev"',
	),
	twice: plan('extend task { reference Issue "Issue" text Issue "Again" }', LINK),
};
const FAILS = new Set(['undeclared', 'wrongForm', 'wrongOwner', 'twice']);

interface Golden {
	entry: string;
	files: string[];
	options: { now: string | null };
	result: unknown;
}
type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
const boot = (): Promise<Engine> => bootNodeEngine({ log: () => {} });

function run(engine: Engine, text: string): { result: string; ok: boolean; ms: number } {
	const files = { 'plan.tjp': text };
	const r = engine.schedule({ files, entry: 'plan.tjp', revision: 1, options: { now: NOW } });
	const { timings, ...result } = r;
	return { result: JSON.stringify(result), ok: r.ok, ms: timings.totalMs };
}

describe.skipIf(!ON)('custom attributes in one engine', () => {
	it('keeps the attributes of one plan out of the next', { timeout: 120_000 }, async () => {
		const names = Object.keys(PLANS);
		const alone = new Map<string, string>();
		for (const name of names) {
			const { result, ok } = run(await boot(), PLANS[name]!);
			expect(ok, name).toBe(!FAILS.has(name));
			alone.set(name, result);
		}
		const engine = await boot();
		// Every plan after every other one.
		for (const a of names)
			for (const b of names) {
				expect(run(engine, PLANS[a]!).result, a).toBe(alone.get(a));
				expect(run(engine, PLANS[b]!).result, `${b} after ${a}`).toBe(alone.get(b));
			}
	});

	it('leaves every golden plan as it is', { timeout: 240_000 }, async () => {
		const engine = await boot();
		const others = Object.values(PLANS);
		// The plan of 1,000 tasks takes longer than the rest together.
		const all = loadCorpus() as Array<{ plan: { id: string; root: string }; golden: Golden }>;
		const corpus = all.filter((c) => c.plan.id !== 'syn-20-scale-1000');
		corpus.forEach(({ plan: p, golden }, i) => {
			run(engine, others[i % others.length]!);
			const result = engine.schedule(planRequest(p, golden, i + 2));
			expect(compareWithGolden(golden, { ...result }), p.id).toEqual([]);
		});
	});

	it('leaves no memory behind', { timeout: 120_000 }, async () => {
		const engine = await boot();
		const memory = (runs: number): number => {
			let bytes = 0;
			for (let i = 0; i < runs; i++) {
				const files = { 'plan.tjp': i % 2 ? PLANS['none']! : PLANS['both']! };
				const r = engine.schedule({ files, entry: 'plan.tjp', revision: i, options: { now: NOW } });
				bytes = r.timings.memoryBytes ?? NaN;
			}
			return bytes / 2 ** 20;
		};
		const mark = memory(40);
		// The leak was 390 KB for each `extend` block: more than 60 MB here. Without it the heap creeps up by a few.
		expect(memory(160) - mark).toBeLessThan(20);
	});

	it('costs little more than without them', { timeout: 60_000 }, async () => {
		const engine = await boot();
		const plain = plan('', '', '', 100);
		const linked = plan('extend task { reference Issue "Issue" }', LINK, '', 100);
		run(engine, plain);
		const times: Array<[number, number]> = [];
		for (let i = 0; i < 9; i++) times.push([run(engine, plain).ms, run(engine, linked).ms]);
		const best = (k: 0 | 1): number => Math.min(...times.map((t) => t[k]));
		expect(best(1) / best(0)).toBeLessThan(1.2);
	});
});
