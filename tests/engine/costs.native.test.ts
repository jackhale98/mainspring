// SPDX-License-Identifier: GPL-2.0-or-later
// The engine's `costs` (result schema v5, ADR-0030) against the reports native TaskJuggler writes for the
// same plans, to the cent and past it: the cost and revenue of every task, in total and up to the status
// date; every account, in total, up to the status date and month by month; and every person's cost.
// TaskJuggler computes these itself when a report asks; the bridge adds them up in its own way
// (engine/bridge/serialize_costs.rb), so this is what proves the bridge.
//
// The values are in tests/fixtures/costs, recorded with engine/golden/record-costs.mjs. syn-31 is compared
// through its golden, which parity holds the browser engine to. syn-20, a large plan that gets its costs
// here, runs in the built engine: opt-in with ENGINE_V5=1 (CI's engine job).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COST_PLANS, reportRows, textHash, withCosts } from '../../engine/golden/costs-plan.mjs';
import { bootNodeEngine } from '../../engine/golden/run-wasm.mjs';
import type { CostsResult, ScheduleRequest, ScheduleResult } from '../../src/engine/protocol';
import { loadCorpus, planRequest, REPO } from '../golden/corpus';

const ON = process.env['ENGINE_V5'] === '1';
const DIR = path.join(REPO, 'tests/fixtures/costs');
const hashes = JSON.parse(fs.readFileSync(path.join(DIR, 'plans.json'), 'utf8')) as Record<string, string>;

function planOf(id: string) {
	const c = loadCorpus().find((x) => x.plan.id === id);
	if (!c) throw new Error(`no plan ${id}`);
	return { ...planRequest(c.plan, c.golden, 1), golden: c.golden };
}

interface Row {
	id: string;
	scenario: string;
	values: number[];
}

/**
 * Compares every row of the plan's reports; the reports print five decimals. Returns how many amounts,
 * and lists the ones that differ.
 */
function compare(id: string, costs: CostsResult | undefined) {
	const scenarios = COST_PLANS.find((p) => p.id === id)?.scenarios ?? [];
	const rows = (name: string): Row[] =>
		reportRows(fs.readFileSync(path.join(DIR, id, `${name}.csv`), 'utf8'), scenarios);
	const of = (scenario: string) => {
		const s = costs?.scenarios[scenario];
		if (!s) throw new Error(`no costs for ${scenario}`);
		return s;
	};
	const different: string[] = [];
	let amounts = 0;
	const same = (what: string, native: number | undefined, ours: number | undefined) => {
		amounts++;
		if (native === undefined || ours === undefined || Math.abs(native - ours) > 0.0000051)
			different.push(`${what}: native ${native}, engine ${ours}`);
	};
	for (const [suffix, key] of [
		['', 'total'],
		['-to-date', 'toDate'],
	] as const) {
		for (const { id: task, scenario, values } of rows(`tasks${suffix}`)) {
			// A task without an amount is not listed.
			const t = of(scenario).tasks[task];
			same(`${task} ${scenario} cost ${key}`, values[0], t?.cost[key] ?? 0);
			same(`${task} ${scenario} revenue ${key}`, values[1], t?.revenue[key] ?? 0);
		}
		for (const { id: account, scenario, values } of rows(`accounts${suffix}`)) {
			// The report has every account, `costs` the two of `balance` and those below them.
			if (costs?.accounts.some((a) => a.id === account))
				same(`${account} ${scenario} ${key}`, values[0], of(scenario).accounts[account]?.[key]);
		}
		for (const { id: person, scenario, values } of rows(`people${suffix}`))
			same(`${person} ${scenario} ${key}`, values[0], of(scenario).people[person]?.[key] ?? 0);
	}
	for (const { id: account, scenario, values } of rows('months')) {
		if (!costs?.accounts.some((a) => a.id === account)) continue;
		const months = of(scenario).accounts[account]?.byMonth ?? [];
		expect(values, `${account}: the months`).toHaveLength(months.length);
		values.forEach((v, i) => same(`${account} ${scenario} month ${i + 1}`, v, months[i]));
	}
	return { amounts, different };
}

describe('costs equal the reports of native TaskJuggler', () => {
	it('syn-31: every kind of charge, credits, account groups, two scenarios', () => {
		const { files, entry, golden } = planOf('syn-31-costs-accounts');
		expect(textHash(files[entry] ?? ''), 'record the reports again').toBe(hashes['syn-31-costs-accounts']);
		// zoe's own chargeset gives her a cost in the report, for tasks that have no account: not here.
		const { amounts, different } = compare('syn-31-costs-accounts', golden.result.costs);
		expect(different.filter((d) => !d.startsWith('zoe '))).toEqual([]);
		expect(different).toHaveLength(4);
		// 13 tasks, 9 accounts and 4 people, in total and to date, and 5 months of each account; twice.
		expect(amounts).toBe(2 * (13 * 4 + 9 * 2 + 4 * 2 + 9 * 5));
	});

	it.skipIf(!ON)(
		'syn-20 with rates, accounts and charges added: 1,225 tasks, 54 people, 36 months',
		async () => {
			const { files, entry } = planOf('syn-20-scale-1000');
			const text = withCosts(files[entry] ?? '');
			expect(textHash(text), 'record the reports again').toBe(hashes['syn-20-scale-1000']);
			const engine = (await bootNodeEngine({ log: () => {} })) as unknown as {
				schedule(r: ScheduleRequest): ScheduleResult;
			};
			const result = engine.schedule({ entry, files: { [entry]: text }, revision: 1 });
			expect(result.ok).toBe(true);
			const { amounts, different } = compare('syn-20-scale-1000', result.costs);
			expect(different).toEqual([]);
			expect(amounts).toBe(1225 * 4 + 4 * 2 + 54 * 2 + 4 * 36);
		},
		120_000,
	);
});
