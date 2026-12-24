// SPDX-License-Identifier: GPL-2.0-or-later
// Properties of the cost intents on the golden plans and the T16 fixtures (text only; costs.engine.test.ts
// schedules results). Costs are turned on, and then random edits follow, moves and new tasks among them. Each
// - is undone byte for byte and leaves no more error nodes than before;
// - leaves no amount without an account and no task with two accounts of one kind (`wrong`);
// - changes, when it is a cost edit, only statements about costs: every other statement, dependency and
//   allocation is as it was, and only text of its task and those in it;
// - keeps, when it is a move, the account and the amount of every task moved.
// A fixed cost or a payment where none was, taken away again, gives back the text byte for byte.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createWorkspace, type WorkspaceSnapshot } from '../../workspace/workspace';
import { buildIndex } from '../index';
import { syntaxIssues } from '../tree';
import { applyIntent } from './apply';
import './costs';
import { accountChoices, costsState, taskCosts } from './costs-read';
import { accountsOf, costStep, intentOf, wrong, type Plan } from './costs-testing';
import { linkCorpora } from './links-testing';
import { textsAfter } from './testing';
import type { EditIntent } from './types';

const CORPUS = linkCorpora();
const RUNS = Number(process.env['COSTS_RUNS'] ?? 120);
const SEED = Number(process.env['COSTS_SEED'] ?? process.env['FC_SEED'] ?? 30);

const errors = (s: WorkspaceSnapshot): number =>
	[...s.files.values()].reduce((n, f) => n + syntaxIssues(f.tree, f.text).length, 0);
const COST = /^(chargeset|charge|purge)$/;

/** Every statement of every task and person but those about costs, and what the index makes of them. */
function rest({ snap, index }: Plan): unknown[] {
	const out: unknown[] = [
		index.dependencies.map((d) => [d.pred, d.succ]),
		index.allocations.map((a) => [a.task, a.resource]),
	];
	for (const s of [...index.tasks.values(), ...index.resources.values()]) {
		out.push(s.id);
		for (const a of s.attrs) {
			const t = snap.files.get(a.statement.file)?.text;
			if (!COST.test(a.keyword)) out.push(t?.sliceString(a.statement.from, a.statement.to));
		}
	}
	return out;
}

const textOf = (p: Plan): Record<string, string> =>
	Object.fromEntries([...p.snap.files].map(([k, f]) => [k, f.text.toString()]));

/** Applies one intent and checks what the module comment says of every edit. */
function step(p: Plan, intent: EditIntent): Plan | string {
	const r = applyIntent(p.snap, p.index, intent);
	if (r.status !== 'edit') {
		const said = r.status === 'refused' && r.at[0];
		const text = said ? p.snap.files.get(said.file)?.text.sliceString(said.from, said.to) : '';
		return r.reason === 'conflicting-attribute' && /^(\w+:)?charge/.test(text ?? '')
			? 'account lost'
			: r.reason;
	}
	const task = 'task' in intent ? p.index.tasks.get(intent.task) : undefined;
	const blocks = task ? [task.decl.block, ...task.supplements.map((s) => s.block)] : [];
	const moves = intent.type === 'moveTask' || intent.type === 'addTask';
	for (const [file, cs] of Object.entries(r.edit.changes)) {
		const before = p.snap.files.get(file)?.text;
		if (!before) throw new Error(file);
		expect(r.edit.inverse[file]?.apply(cs.apply(before)).toString()).toBe(before.toString());
		if (task && !moves)
			cs.iterChanges((from, to) => {
				const home = blocks.some(
					(b) => b.file === file && b.from <= from && to <= before.lineAt(b.to).to,
				);
				expect(home).toBe(true);
			});
	}
	const snap = createWorkspace({ entry: p.snap.entry, files: textsAfter(p.snap, r) }).snapshot();
	const next = { snap, index: buildIndex(snap, undefined, { cache: null }) };
	expect(errors(snap)).toBeLessThanOrEqual(errors(p.snap));
	// A plan that is wrong already stays so.
	const fine = wrong(p).length === 0;
	if (fine) expect(wrong(next)).toEqual([]);
	if (!moves) expect(rest(next)).toEqual(rest(p));
	if (intent.type === 'moveTask' && fine) {
		const [was, is] = [accountsOf(p), accountsOf(next)];
		const to = `${intent.parent === null ? '' : `${intent.parent}.`}${intent.task.split('.').at(-1)}`;
		for (const [id, said] of was) {
			const inside = id === intent.task || id.startsWith(`${intent.task}.`);
			const now = inside ? to + id.slice(intent.task.length) : id;
			const lock = taskCosts(p.snap, p.index, id);
			if (lock?.lock || lock?.accountLock || !is.has(now)) continue;
			// One without an account takes that of its new group.
			if (inside && said.startsWith('- ')) continue;
			// The new parent can move with it: its id is then another one.
			expect(is.get(now), `${id} to ${now}`).toBe(said);
		}
	}
	return next;
}

const usual = (p: Plan): string | undefined => {
	const state = costsState(p.snap, p.index);
	return accountChoices(state, 'cost')[0]?.id;
};

describe('costs on the corpora', () => {
	it('on, and random edits: local, invertible, still parse, no amount lost', () => {
		const counts = new Map<string, number>();
		const count = (k: string): void => void counts.set(k, (counts.get(k) ?? 0) + 1);
		fc.assert(
			fc.property(
				fc.integer({ min: 0, max: CORPUS.length - 1 }),
				fc.array(costStep, { minLength: 1, maxLength: 5 }),
				(i, steps) => {
					const c = CORPUS[i];
					if (!c || c.index.tasks.size > 300) return count('large');
					const on = step(c, { type: 'setUpCosts', rate: '400', currency: 'USD' });
					count(`on ${typeof on === 'string' ? on : 'edit'}`);
					let p: Plan = typeof on === 'string' ? c : on;
					for (const s of steps) {
						const intent = intentOf(p, s);
						if (!intent) continue;
						const next = step(p, intent);
						count(`${intent.type} ${typeof next === 'string' ? next : 'edit'}`);
						if (typeof next === 'string') continue;
						const back: EditIntent | null =
							intent.type === 'setFixedCost'
								? { ...intent, cost: null }
								: intent.type === 'setPayment'
									? { ...intent, amount: null }
									: null;
						const old = 'task' in intent ? taskCosts(p.snap, p.index, intent.task) : null;
						// A payment takes the place of an account of the milestone's own; what it was is then lost.
						const kept =
							intent.type !== 'setPayment' ||
							old?.account?.from !== null ||
							(!intent.task.includes('.') && old.account.ids[0] === usual(p));
						if (back && !old?.charge && old?.account && kept) {
							const gone = step(next, back);
							expect(typeof gone === 'string' ? gone : textOf(gone)).toEqual(textOf(p));
							count(`${intent.type} back`);
						}
						p = next;
					}
				},
			),
			{ numRuns: RUNS, seed: SEED },
		);
		console.log('costs:', JSON.stringify([...counts].sort()));
		if (process.env['COSTS_LOG'])
			process.stdout.write(
				`${[...counts]
					.sort()
					.map((x) => x.join(' '))
					.join('\n')}\n`,
			);
		for (const type of ['setFixedCost', 'setPayment', 'setTaskAccount', 'moveTask', 'addTask'])
			expect(counts.get(`${type} edit`) ?? 0, type).toBeGreaterThan(0);
		expect(counts.get('on edit') ?? 0).toBeGreaterThan(RUNS / 4);
	}, 240_000);
});
