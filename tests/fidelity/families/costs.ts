// SPDX-License-Identifier: GPL-2.0-or-later
// The seven intents of costs (ADR-0030). The oracle:
// - they write and remove statements about costs and nothing else: with those (and braces and blanks) taken
//   out, the lines an edit touches read the same before and after;
// - an amount and an account stay in the blocks of their task (its subtasks included: the first account of a
//   group puts `purge chargeset` in front of the ones inside); accounts, rate and `balance` at the top level.
//   Only turning on writes in both, and the currency in the project header;
// - the plan means what it did, apart from that currency.
// A generated plan has no costs, so most cases give it some first (`Drawn.prior`).
import '../../../src/lib/tjp/edit/costs';
import type { EditIntent, IntentType } from '../../../src/lib/tjp/edit/types';
import { lineEndOf, lineStartOf, normValue, type Facts, type Rg, type Sem } from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Change, Drawn, Family } from './types';
import { giveLine, isLeaf, own, subtreeOf, task } from './util';

const ACCOUNTS =
	'rate 300\naccount cost "Cost" {\n  account work "Work"\n  account goods "Goods"\n}\naccount income "Income"';
const AMOUNTS = ['0', '90.25', '1200', '7'];
const WHEN = ['onstart', 'onend', 'perday'] as const;

/** Every statement about costs, as an edit may write or remove it. */
const COSTS =
	/\b(?:purge\s+chargeset|chargeset\s+[\w.]+|charge\s+[\d.]+\s+\w+|balance\s+\w+\s+\w+|rate\s+[\d.]+|currency\s+"[^"]*"|account\s+\w+\s+"[^"]*")/g;
const rest = (text: string): string => text.replace(COSTS, '').replace(/[\s{}]+/g, '');

/** The lines a change touches say the same apart from costs. */
function onlyCosts(c: Change, f: Facts): boolean {
	const text = f.texts[c.file] ?? '';
	const from = lineStartOf(text, c.from);
	const to = lineEndOf(text, c.to);
	const after = text.slice(from, c.from) + c.insert + text.slice(c.to, to);
	return rest(text.slice(from, to)) === rest(after);
}

const inside = (c: Change, r: Rg): boolean => c.file === r.file && r.from <= c.from && c.to <= r.to;
/** The blocks of tasks; without a body the line's end too, where a first one goes on behind a comment. */
const blocksOf = (f: Facts, ids: readonly string[]): Rg[] =>
	ids.flatMap((id) => {
		const { block, body, suppBlocks } = task(f, id);
		const to = body ? block.to : lineEndOf(f.texts[block.file] ?? '', block.to);
		return [{ ...block, to }, ...(suppBlocks ?? [])];
	});

/** Accounts, their `balance` when costs are on, and an account for some of the top-level tasks. */
function given(f: Facts, rng: Rng, on: boolean): Change[] | null {
	const p = f.project;
	if (!p || !f.frameDates) return null;
	const { file, to } = p.block;
	const text = `\n\n${ACCOUNTS}${on ? '\nbalance cost income' : ''}`;
	const out: Change[] = [{ file, from: to, to, insert: text }];
	for (const t of f.tasks)
		if (t.parent === null && t.macroWords.size === 0 && rng.chance(0.8)) {
			const line = giveLine(f, t.body, `chargeset ${rng.pick(['work', 'work', 'income'])}`);
			if (line) out.push(line.change);
		}
	return out.sort((a, b) => a.from - b.from);
}

function intentOf(type: IntentType, f: Facts, rng: Rng): EditIntent | null {
	const rate = rng.pick(AMOUNTS);
	if (type === 'setUpCosts') return { type, rate, currency: rng.pick(['USD', 'EUR', 'CHF']) };
	if (type === 'turnOffCosts') return { type };
	if (type === 'setDefaultRate') return { type, rate: rng.chance(0.2) ? null : rate };
	if (type === 'addAccount')
		return {
			type,
			name: rng.pick(['Travel', 'Work', 'Kosten 2']),
			parent: rng.pick(['cost', 'income']),
		};
	const milestones = f.tasks.filter((t) => isLeaf(t) && own(t, 'milestone').length > 0);
	const from = type === 'setPayment' ? milestones : f.tasks;
	if (from.length === 0) return null;
	const { id } = rng.pick(from);
	if (type === 'setPayment') return { type, task: id, amount: rate };
	if (type === 'setTaskAccount')
		return {
			type,
			task: id,
			account: rng.chance(0.2) ? null : rng.pick(['work', 'goods', 'income']),
		};
	return type === 'setFixedCost'
		? { type, task: id, cost: { amount: rate, when: rng.pick(WHEN) } }
		: null;
}

function draw(type: IntentType, f: Facts, rng: Rng): Drawn | null {
	const intent = intentOf(type, f, rng);
	if (!intent) return null;
	// A golden plan is used as it is: most have no costs, and refuse.
	if (!f.frameDates) return { intent };
	if (rng.chance(0.06)) {
		if (intent.type === 'setUpCosts' || intent.type === 'setDefaultRate')
			return { intent: { ...intent, rate: '1,200' }, mustRefuse: ['invalid-value'] };
		if (intent.type === 'setFixedCost')
			// Per day on a milestone is refused with costs on too; either reason is true.
			return {
				intent,
				mustRefuse: ['costs-off', 'macro-in-body', 'text-only', 'milestone-per-day'],
			};
	}
	if (type === 'setUpCosts' && rng.chance(0.6)) return { intent };
	const prior = given(f, rng, type !== 'setUpCosts');
	return prior && { intent, prior };
}

export const costsFamily: Family = {
	name: 'costs',
	types: [
		'setUpCosts',
		'turnOffCosts',
		'setDefaultRate',
		'setFixedCost',
		'setPayment',
		'setTaskAccount',
		'addAccount',
	],
	draw: (type, f, _sem, rng, aim) => (aim ? null : draw(type, f, rng)),
	region(intent: EditIntent) {
		return (c, f) => {
			if (!onlyCosts(c, f)) return false;
			const all = blocksOf(
				f,
				f.tasks.map((t) => t.id),
			);
			if (intent.type === 'setUpCosts')
				return !f.tasks.some(
					// What goes in just before a subtask is its group's.
					(t) => t.parent !== null && inside(c, t.block) && c.to > t.block.from,
				);
			if ('task' in intent)
				return blocksOf(f, subtreeOf(f.tasks, intent.task)).some((r) => inside(c, r));
			return ![...all, ...f.resTree.map((r) => r.block)].some((r) => inside(c, r));
		};
	},
	expect(sem, _f, intent): Sem {
		if (intent.type !== 'setUpCosts' || !intent.currency) return sem;
		const out = structuredClone(sem);
		const had = out.project?.attrs['currency'] ?? [];
		if (out.project)
			out.project.attrs['currency'] = [...had.slice(0, -1), normValue(`"${intent.currency}"`)];
		return out;
	},
};
