// SPDX-License-Identifier: GPL-2.0-or-later
// The cost intents against the wasm engine (ADR-0030):
// - on golden plans, turning costs on, amounts, accounts and rates move no date and no booking and give no new
//   message, and TaskJuggler counts what was written: a payment as revenue, a fixed cost as cost;
// - a move changes no amount: while the dates stay, each task and each account has what it had;
// - no edit of a random row gives a plan TaskJuggler refuses.
// That the engine's amounts are native TaskJuggler's is tests/engine/costs.native.test.ts.
// Needs the built engine; skipped without it unless TJP_EDIT_ENGINE=1.
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { linkCorpora } from './links-testing';
import type { ScheduleResult } from '../../../engine/protocol';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex } from '../index';
import { applyIntent } from './apply';
import './costs';
import { giveAccounts, taskCosts } from './costs-read';
import { costStep, intentOf, type Plan } from './costs-testing';
import { HAS_ENGINE, run as schedule } from './freeze-testing';
import { textsAfter } from './testing';
import type { EditIntent } from './types';

vi.setConfig({ testTimeout: 600_000 });
const SEED = Number(process.env['FC_SEED'] ?? 31);
const RUNS = Number(process.env['COSTS_ENGINE_RUNS'] ?? 25);

const read = (entry: string, files: Record<string, string>): Plan => {
	const snap = createWorkspace({ entry, files }).snapshot();
	return { snap, index: buildIndex(snap, undefined, { cache: null }) };
};
const textOf = (p: Plan): Record<string, string> =>
	Object.fromEntries([...p.snap.files].map(([k, f]) => [k, f.text.toString()]));
const run = (p: Plan): Promise<ScheduleResult> => schedule(textOf(p), p.snap.entry);
function edit(p: Plan, intent: EditIntent): Plan | string {
	const r = applyIntent(p.snap, p.index, intent);
	return r.status === 'edit' ? read(p.snap.entry, textsAfter(p.snap, r)) : r.reason;
}
function must(p: Plan, intent: EditIntent): Plan {
	const r = edit(p, intent);
	if (typeof r === 'string') throw new Error(`${r}: ${JSON.stringify(intent)}`);
	return r;
}

/** Dates, bookings and messages: what costs must not touch. */
const schedules = (r: ScheduleResult): unknown => [
	r.ok,
	r.tasks.map((t) => [t.id, Object.values(t.scenarios).map((s) => [s.start, s.end])]),
	r.bookings,
	r.messages.map((m) => m.id).sort(),
];
const bad = (r: ScheduleResult): string[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal').map((m) => m.id);

const PLANS = linkCorpora().filter((c) => c.golden !== null && c.index.tasks.size <= 120);
const on: EditIntent = { type: 'setUpCosts', rate: '400', currency: 'USD' };

describe.skipIf(!HAS_ENGINE)('costs on the engine', () => {
	it('costs on, an amount, a payment and an account change no schedule (golden plans)', async () => {
		let plans = 0;
		let payments = 0;
		for (const c of PLANS) {
			const p = edit(c, on);
			if (typeof p === 'string') continue;
			const before = await run(c);
			const after = await run(p);
			if (!before.ok) {
				expect(bad(after), c.name).toEqual(bad(before));
				continue;
			}
			expect(schedules(after), c.name).toEqual(schedules(before));
			expect(after.costs?.currency).toBe('USD');
			plans++;
			let q = p;
			const top = Object.keys(before.tasks[0]?.scenarios ?? {})[0] ?? 'plan';
			const total = (r: ScheduleResult, id: string) => r.costs?.scenarios[top]?.accounts[id]?.total;
			const ids = [...p.index.tasks.keys()];
			const leaf = ids.find((id) => {
				const t = taskCosts(q.snap, q.index, id);
				return t && !t.milestone && t.account && !t.lock && !p.index.tasks.get(id)?.children.length;
			});
			const stone = ids.find((id) => {
				const t = taskCosts(q.snap, q.index, id);
				return t?.milestone && !t.lock && !t.accountLock;
			});
			const amounts = { type: 'setFixedCost', cost: { amount: '90.25', when: 'onend' } } as const;
			if (leaf) q = must(q, { ...amounts, task: leaf });
			if (stone) q = must(q, { type: 'setPayment', task: stone, amount: '9000' });
			const more = await run(q);
			expect(schedules(more), c.name).toEqual(schedules(before));
			const { costAccount = '', revenueAccount = '' } = more.costs ?? {};
			const added = (id: string) => (total(more, id) ?? 0) - (total(after, id) ?? 0);
			expect(added(costAccount), c.name).toBeCloseTo(leaf ? 90.25 : 0, 5);
			expect(added(revenueAccount), c.name).toBeCloseTo(stone ? 9000 : 0, 5);
			if (stone) payments++;
		}
		expect(plans).toBeGreaterThan(15);
		expect(payments).toBeGreaterThan(3);
	});

	it('one press gives the tasks without an account one', async () => {
		let given = 0;
		for (const c of PLANS) {
			const first = edit(c, on);
			if (typeof first === 'string') continue;
			// As someone would who takes the accounts off again.
			const root = first.index.taskRoots[0] ?? '';
			const p = edit(first, { type: 'setTaskAccount', task: root, account: null });
			if (typeof p === 'string') continue;
			const r = await run(p);
			const lost = Object.values(r.costs?.scenarios ?? {})[0]?.withoutAccount ?? [];
			const batch = giveAccounts(p.snap, p.index, lost);
			if (!r.ok || !batch) continue;
			const after = await run(must(p, batch));
			// What a macro writes about a task can only be changed in the text.
			const left = Object.values(after.costs?.scenarios ?? {})[0]?.withoutAccount ?? [];
			const open = left.filter((id) => taskCosts(p.snap, p.index, id)?.accountLock === null);
			expect(open, c.name).toEqual([]);
			expect(left.length).toBeLessThan(lost.length);
			expect(schedules(after), c.name).toEqual(schedules(r));
			given++;
		}
		expect(given).toBeGreaterThan(8);
	});

	it('random edits: no plan TaskJuggler refuses, and moves keep every amount', async () => {
		const counts = new Map<string, number>();
		const count = (k: string): void => void counts.set(k, (counts.get(k) ?? 0) + 1);
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 0, max: PLANS.length - 1 }),
				fc.array(costStep, { minLength: 3, maxLength: 6 }),
				async (i, steps) => {
					const c = PLANS[i];
					if (!c) return;
					const first = edit(c, on);
					let p: Plan = typeof first === 'string' ? c : first;
					let r = await run(p);
					if (!r.ok) return count('not a plan');
					for (const s of steps) {
						// Most places are refused to a task (its links, its people): several are tried.
						const [intent, next] = [0, 1, 2, 3, 4, 5, 6, 7].reduce<Tried>(
							(was, n) => {
								if (n > 0 && (s.kind !== 'move' || typeof was[1] === 'object')) return was;
								const i = intentOf(p, { ...s, task: s.task + n, other: s.other + n });
								return [i, i && edit(p, i)];
							},
							[null, null],
						);
						if (!intent || !next || typeof next === 'string') continue;
						const now = await run(next);
						// What a move does to the dates is the affair of the task tree's own tests.
						if (intent.type === 'moveTask' && !now.ok) {
							expect(bad(now).filter((m) => /charge|account/.test(m))).toEqual([]);
							count('moved, no schedule');
							continue;
						}
						expect(bad(now), JSON.stringify(intent)).toEqual([]);
						count(intent.type);
						if (intent.type === 'moveTask') {
							const to = `${intent.parent === null ? '' : `${intent.parent}.`}${intent.task.split('.').at(-1)}`;
							const map = (id: string): string =>
								id === intent.task || id.startsWith(`${intent.task}.`)
									? to + id.slice(intent.task.length)
									: id;
							count(same(r, now, map, perDay(p)) ? 'moved, amounts kept' : 'moved, other dates');
						} else if (intent.type !== 'addTask') expect(schedules(now)).toEqual(schedules(r));
						[p, r] = [next, now];
					}
				},
			),
			{ numRuns: RUNS, seed: SEED },
		);
		if (process.env['COSTS_LOG'])
			process.stdout.write(
				`${[...counts]
					.sort()
					.map((x) => x.join(' '))
					.join('\n')}\n`,
			);
	});
});

type Tried = readonly [EditIntent | null, Plan | string | null];

/** The tasks that cost something for each day: a group among them costs more when it lasts longer. */
const perDay = (p: Plan): ReadonlySet<string> =>
	new Set(
		[...p.index.tasks.keys()].filter(
			(id) => taskCosts(p.snap, p.index, id)?.charge?.when === 'perday',
		),
	);

/** Checks the amounts of a moved plan; false when dates changed, so that something else is due. */
function same(
	a: ScheduleResult,
	b: ScheduleResult,
	map: (id: string) => string,
	timed: ReadonlySet<string>,
): boolean {
	const spans = (r: ScheduleResult, ids: ReadonlySet<string>) =>
		r.tasks
			.filter((t) => ids.has(t.id))
			.map((t) => Object.values(t.scenarios).map((s) => [s.start, s.end]));
	if (JSON.stringify(spans(a, timed)) !== JSON.stringify(spans(b, new Set([...timed].map(map)))))
		return false;
	const leaves = (r: ScheduleResult) => {
		const groups = new Set(r.tasks.map((t) => t.parent));
		return r.tasks.filter((t) => !groups.has(t.id));
	};
	const dates = (r: ScheduleResult, to: (id: string) => string): string =>
		JSON.stringify([
			leaves(r)
				.map((t) => [to(t.id), Object.values(t.scenarios).map((s) => [s.start, s.end])].join())
				.sort(),
			r.bookings.map((x) => JSON.stringify({ ...x, task: to(x.task) })).sort(),
		]);
	if (dates(a, map) !== dates(b, (id) => id)) return false;
	for (const [sc, was] of Object.entries(a.costs?.scenarios ?? {})) {
		const is = b.costs?.scenarios[sc];
		// Work without an account takes that of its new group.
		if (was.withoutAccount.length !== is?.withoutAccount.length) return true;
		for (const [id, x] of Object.entries(was.accounts)) {
			expect(is.accounts[id]?.total, id).toBeCloseTo(x.total, 5);
			expect(is.accounts[id]?.toDate, id).toBeCloseTo(x.toDate, 5);
		}
		for (const t of leaves(a)) {
			const [x, y] = [was.tasks[t.id], is.tasks[map(t.id)]];
			expect(y?.cost.total ?? 0, t.id).toBeCloseTo(x?.cost.total ?? 0, 5);
			expect(y?.revenue.total ?? 0, t.id).toBeCloseTo(x?.revenue.total ?? 0, 5);
		}
	}
	return true;
}
