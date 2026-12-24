// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The read side of costs (`CostsApi`, costs-types.ts): what the text says, for the views. Pure, and it
 * works without the handlers (costs.ts).
 */
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { ResourceId, SymbolIndex, TaskId, TaskSymbol } from '../index';
import { parseString } from '../values';
import { mayWrite } from './costs-macros';
import { costsOf, idsOf, type SetInForce } from './costs-facts';
import { firstUsable, planCosts, sideOf, type PlanCosts } from './costs-model';
import type {
	AccountRow,
	CostLock,
	CostsApi,
	CostsState,
	PersonRate,
	TaskAccount,
	TaskCosts,
} from './costs-types';
import { accountOps, followers } from './costs-write';
import { isMilestone, stateReader } from './dep-graph';
import { inheritedSites, otherScenarioSites, ownSites, readBefore } from './props';
import { isRefused, type EditContext, type EditOp, type IntentOf } from './types';

const contextOf = (ws: WorkspaceSnapshot, index: SymbolIndex): EditContext => ({
	ws,
	index,
	opts: {},
});

/** Names people give the two accounts; those the app writes among them. */
const COST = /^(costs?|expenses?)(_\d+)?$/i;
const REVENUE = /^(revenues?|income|earnings)(_\d+)?$/i;

const tops = (p: PlanCosts): string[] =>
	p.accounts.filter((a) => a.parent === null && !a.people).map((a) => a.id);

/** The two accounts turning costs on uses again: the only ones named so. */
export function foundAccounts(
	ws: WorkspaceSnapshot,
	p: PlanCosts,
): { cost: string; revenue: string } | null {
	const cost = tops(p).filter((id) => COST.test(id));
	const revenue = tops(p).filter((id) => REVENUE.test(id));
	const [c, r] = [cost[0], revenue[0]];
	if (cost.length !== 1 || revenue.length !== 1 || !c || !r) return null;
	return firstUsable(ws, p, c) && firstUsable(ws, p, r) ? { cost: c, revenue: r } : null;
}

export const mustChoose = (ws: WorkspaceSnapshot, p: PlanCosts): boolean =>
	tops(p).length > 1 && foundAccounts(ws, p) === null;

export const planLock = (p: PlanCosts): CostLock | null =>
	p.hidden ?? (p.balances.length > 1 ? 'several' : (p.balances[0]?.lock ?? null));

export const costsState: CostsApi['costsState'] = (ws, index): CostsState => {
	const p = planCosts(ws, index);
	const written = index.project?.attrs.filter((a) => a.keyword === 'currency').at(-1)?.value;
	const text = written && ws.files.get(written.file)?.text.sliceString(written.from, written.to);
	const currency = text ? parseString(text) : null;
	const rate = p.rates.at(-1);
	const ctx = contextOf(ws, index);
	return {
		on: p.on !== null,
		cost: p.on?.cost ?? null,
		revenue: p.on?.revenue ?? null,
		lock: planLock(p),
		accounts: p.accounts.map((a) => ({
			id: a.id,
			name: a.name,
			parent: a.parent,
			side: sideOf(p, a.id),
			group: a.group,
			people: a.people,
			at: a.at,
		})),
		found: p.on ? null : foundAccounts(ws, p),
		choose: !p.on && mustChoose(ws, p),
		currency: currency?.ok
			? { name: currency.value, written: true }
			: { name: 'EUR', written: false },
		rate: {
			amount: rate?.lock === 'macro' ? null : (rate?.ids?.[0] ?? null),
			late:
				!!rate &&
				[...index.resources.values()].some((r) => readBefore(ctx, r.decl.header, rate.at)),
			lock: p.hiddenRate ?? (p.rates.length > 1 ? 'several' : (rate?.lock ?? null)),
		},
	};
};

export const accountChoices: CostsApi['accountChoices'] = (state, side): AccountRow[] =>
	state.accounts.filter((a) => a.side === side && !a.group && !a.people);

/** Every task below and with `id`. */
function within(index: SymbolIndex, id: TaskId): TaskSymbol[] {
	const sym = index.tasks.get(id);
	return sym ? [sym, ...sym.children.flatMap((c) => within(index, c))] : [];
}

/** Whether nothing in a task, whatever the scenario, says anything about its account, or may. */
function untouched(ctx: EditContext, id: TaskId): boolean {
	const costs = costsOf(ctx.ws, ctx.index);
	const all = within(ctx.index, id);
	const ids = new Set<string | null>(all.map((s) => s.id));
	return (
		all.every((s) => {
			const f = costs.of(s);
			return f.unknown === null && f.own.every((x) => x.what === 'charge');
		}) && !ctx.index.unresolved.some((u) => u.kind === 'task' && ids.has(u.parent))
	);
}

/** `chargeset` at the start of a top-level task, or null where it is left alone (`leftOut`). */
export function startOps(ctx: EditContext, id: TaskId, account: string): EditOp[] | null {
	const sym = ctx.index.tasks.get(id);
	if (!sym || sym.expandedOnly || sym.idSource !== 'text' || !untouched(ctx, id)) return null;
	if (ctx.index.visits.filter((v) => v.file === sym.decl.block.file).length > 1) return null;
	const ops = accountOps(ctx, sym, [`chargeset ${account}`]);
	return isRefused(ops) ? null : ops;
}

export const leftOut: CostsApi['leftOut'] = (ws, index) => {
	const ctx = contextOf(ws, index);
	const p = planCosts(ws, index);
	const costs = costsOf(ws, index);
	const usual = p.on && firstUsable(ws, p, p.on.cost)?.id;
	return index.taskRoots.filter((id) => {
		const sym = index.tasks.get(id);
		if (!sym) return false;
		const f = costs.of(sym);
		// While costs are on, a task with an account of its own at its top is not left out.
		if (p.on && f.unknown === null && f.inForce.length > 0) return false;
		return startOps(ctx, id, usual ?? 'x') === null;
	});
};

export const personRate: CostsApi['personRate'] = (
	ws,
	index,
	person: ResourceId,
): PersonRate | null => {
	const sym = index.resources.get(person);
	if (!sym) return null;
	const ctx = contextOf(ws, index);
	const text = (s: { value: { file: string; from: number; to: number } | null } | undefined) =>
		(s?.value && ws.files.get(s.value.file)?.text.sliceString(s.value.from, s.value.to)) ?? null;
	const own = ownSites(index, sym.attrs, 'rate');
	const last = own.at(-1);
	const above = inheritedSites(ctx, sym, 'rate').at(-1);
	const from =
		above &&
		[...index.resources.values()].find((r) => r.attrs.some((a) => a.statement === above.statement));
	const global = planCosts(ws, index).rates.filter((r) => readBefore(ctx, r.at, sym.decl.header));
	const plain = text(above) ?? global.at(-1)?.ids?.[0] ?? null;
	const lock: CostLock | null =
		sym.expandedOnly ||
		own.some((s) => s.textOnly) ||
		mayWrite(ws, index, sym.bodyMacroCalls, ['rate']).length > 0
			? 'macro'
			: otherScenarioSites(index, sym.attrs, 'rate').length > 0
				? 'scenario'
				: sym.sharedWith.length > 0
					? 'shared'
					: null;
	return {
		own: last ? text(last) : null,
		inherited: plain === null ? null : { amount: plain, from: above ? (from?.id ?? null) : null },
		lock,
	};
};

const accountIn = (sets: readonly SetInForce[], id: TaskId): TaskAccount | null => {
	const from = sets.at(-1)?.from;
	return from === undefined ? null : { ids: idsOf(sets), from: from === id ? null : from };
};

/** Whether what a charge adds to is revenue. */
export const isRevenue = (p: PlanCosts, sets: readonly SetInForce[]): boolean =>
	sets.length > 0 && idsOf(sets).every((id) => sideOf(p, id) === 'revenue');

/** Why the account, and why the amount, can only be changed in the text. */
export function locksOf(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	sym: TaskSymbol,
): { account: CostLock | null; charge: CostLock | null } {
	const f = costsOf(ws, index).of(sym);
	const sets = f.own.filter((s) => s.what === 'set');
	const charges = f.own.filter((s) => s.what === 'charge');
	// A call right behind a statement of its own is read as a part of it: nothing can be written between them.
	const whole: CostLock | null =
		sym.expandedOnly || f.unknown === 'macro' || f.own.some((s) => s.lock === 'macro')
			? 'macro'
			: sym.sharedWith.length > 0
				? 'shared'
				: null;
	const account =
		whole ??
		f.unknown ??
		f.own.find((s) => s.what !== 'charge' && s.lock)?.lock ??
		(sets.length > 1 || (sets.length === 1 && f.inForce.length > 1) ? 'several' : null);
	const charge =
		whole ??
		f.unknown ??
		charges.find((s) => s.lock)?.lock ??
		(charges.length > 1 || f.inForce.length > 1 ? 'several' : null);
	return { account, charge };
}

export const milestoneIn = (ws: WorkspaceSnapshot, index: SymbolIndex, sym: TaskSymbol): boolean =>
	sym.children.length === 0 && isMilestone(stateReader(ws, index)(sym.id).state, false);

export const taskCosts: CostsApi['taskCosts'] = (ws, index, task): TaskCosts | null => {
	const sym = index.tasks.get(task);
	if (!sym) return null;
	const p = planCosts(ws, index);
	const costs = costsOf(ws, index);
	const f = costs.of(sym);
	const milestone = milestoneIn(ws, index, sym);
	const locks = locksOf(ws, index, sym);
	const charge = f.own.find((s) => s.what === 'charge' && s.lock !== 'scenario');
	const file = charge?.value && ws.files.get(charge.value.file);
	const amount =
		file && charge.value ? file.text.sliceString(charge.value.from, charge.value.to) : '';
	return {
		milestone,
		account: accountIn(f.inForce, task),
		inherited: accountIn(f.inherited, task),
		accountLock: locks.account,
		charge: /^\d/.test(amount)
			? { amount, when: (charge?.when ?? 'onstart') as NonNullable<TaskCosts['charge']>['when'] }
			: null,
		chargeIs: milestone && isRevenue(p, f.inForce) ? 'payment' : 'cost',
		follow: followers(costs, sym)
			.filter((s) => costs.own(s).some((x) => x.what === 'charge'))
			.filter((s) => costs.own(s).every((x) => x.what !== 'set'))
			.map((s) => s.id),
		lock: locks.charge,
	};
};

export const giveAccounts: CostsApi['giveAccounts'] = (
	ws,
	index,
	tasks,
): IntentOf<'batch'> | null => {
	const p = planCosts(ws, index);
	if (!p.on) return null;
	const ctx = contextOf(ws, index);
	const costs = costsOf(ws, index);
	const chosen = new Set<TaskId>();
	for (const id of tasks) {
		let sym = index.tasks.get(id);
		if (!sym || locksOf(ws, index, sym).account || costs.of(sym).inForce.length > 0) continue;
		while (sym.parent !== null && untouched(ctx, sym.parent)) {
			const up = index.tasks.get(sym.parent);
			if (!up || up.expandedOnly) break;
			sym = up;
		}
		chosen.add(sym.id);
	}
	const intents = [...chosen].flatMap((task) => {
		const sym = index.tasks.get(task);
		const account = sym && firstUsable(ws, p, p.on?.cost ?? '', sym.decl.header)?.id;
		return account ? [{ type: 'setTaskAccount', task, account } as const] : [];
	});
	return intents.length > 0 ? { type: 'batch', intents } : null;
};
