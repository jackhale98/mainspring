// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setFixedCost`, `setPayment` and `setTaskAccount` (ADR-0030): `charge` and `chargeset` in a task.
 *
 * - **Fixed cost.** An amount that is there gets the new number and time, nothing else of the statement
 *   changes. A new one uses the account the task has; without one it gets the first cost account. A
 *   milestone in a group that counts as revenue gets a cost account of its own, which goes again with the
 *   amount. Otherwise removing it takes the `charge` away and leaves the account.
 * - **Payment**, for milestones only: `charge ... onstart` on the first revenue account, unless the
 *   milestone has one already. `purge chargeset` comes first where something is inherited, or it would
 *   count as a cost too. Removing a payment takes all of it away; a milestone at the top level, which
 *   inherits nothing, then gets the first cost account back. Another account of its own, whose place the
 *   payment took, is not known any more; Undo has it.
 * - **Account.** The same as the inherited one means none of its own. Subtasks and their amounts go along
 *   (`TaskCosts.follow`).
 *
 * Every edit is read again: one that would leave an amount without an account, or a task with two of one
 * kind, is refused. What `shield` writes keeps the tasks inside that have their own (costs-write.ts).
 */
import type { TjpFile } from '../document';
import type { SourceRange, TaskId, TaskSymbol } from '../index';
import type { IntentHandler } from './apply';
import { costsOf, idsOf, type CostSite, type TaskFacts } from './costs-facts';
import { firstUsable, planCosts, sideOf, type Account, type PlanCosts } from './costs-model';
import { isRevenue, locksOf, milestoneIn } from './costs-read';
import {
	accountOps,
	AMOUNT,
	chargeOps,
	checked,
	lockRefusal,
	removeSites,
	shield,
} from './costs-write';
import { fileText, replaceSpan } from './layout';
import { hasComment, reading } from './opaque-body';
import { fileOf, readBefore } from './props';
import { subtree } from './refs';
import { taskOf } from './task-attrs-checks';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
} from './types';

interface Target {
	readonly sym: TaskSymbol;
	readonly at: readonly SourceRange[];
	readonly plan: PlanCosts;
	readonly facts: TaskFacts;
	readonly charge: CostSite | undefined;
	readonly sets: readonly CostSite[];
	readonly purges: readonly CostSite[];
	readonly locks: ReturnType<typeof locksOf>;
}

function targetOf(ctx: EditContext, id: TaskId): Target | Refused {
	const sym = taskOf(ctx, id);
	if (isRefused(sym)) return sym;
	const facts = costsOf(ctx.ws, ctx.index).of(sym);
	const of = (what: CostSite['what']): CostSite[] => facts.own.filter((s) => s.what === what);
	return {
		sym,
		at: [sym.decl.header],
		plan: planCosts(ctx.ws, ctx.index),
		facts,
		charge: of('charge')[0],
		sets: of('set'),
		purges: of('purge'),
		locks: locksOf(ctx.ws, ctx.index, sym),
	};
}

/** The first account of a side this task can be charged to. */
function usual(ctx: EditContext, t: Target, side: 'cost' | 'revenue'): Account | Refused {
	const { on } = t.plan;
	if (!on) return refused('costs-off', t.at);
	const found = firstUsable(ctx.ws, t.plan, on[side], t.sym.decl.header);
	if (found) return found;
	const later = firstUsable(ctx.ws, t.plan, on[side]);
	return later ? refused('reading-order', [later.at]) : refused('cost-form', t.at);
}

const finish = (ctx: EditContext, t: Target, ops: EditOp[] | Refused): IntentPlan =>
	isRefused(ops) ? ops : checked(ctx, ops, subtree(ctx.index, 'task', t.sym.id));

/** Puts `insert` in the place of a word of a statement. */
function rewrite(ctx: EditContext, site: CostSite, insert: string): EditOp[] | Refused {
	if (!site.value) return refused('cost-form', [site.at]);
	const file = fileOf(ctx, site.value);
	return isRefused(file) ? file : reading([replaceSpan(file, site.value, insert)], [site.at]);
}

/** The amount and time of a charge that is there. */
function recharge(
	ctx: EditContext,
	charge: CostSite,
	amount: string,
	when: string,
): EditOp[] | Refused {
	if (charge.when === when) return rewrite(ctx, charge, amount);
	if (hasComment(ctx, charge.at)) return refused('cost-form', [charge.at]);
	const file = fileOf(ctx, charge.at);
	if (isRefused(file) || !charge.value) return refused('cost-form', [charge.at]);
	const span = { from: charge.value.from, to: charge.at.to };
	return reading([replaceSpan(file, span, `${amount} ${when}`)], [charge.at]);
}

const amountOf = (ctx: EditContext, c: CostSite): string => {
	const file: TjpFile | undefined = c.value ? ctx.ws.files.get(c.value.file) : undefined;
	return file && c.value ? fileText(file).slice(c.value.from, c.value.to) : '';
};

const sameAmount = (ctx: EditContext, c: CostSite, amount: string, when: string): boolean =>
	c.when === when && Number(amountOf(ctx, c)) === Number(amount);

function planSetFixedCost(ctx: EditContext, intent: IntentOf<'setFixedCost'>): IntentPlan {
	const t = targetOf(ctx, intent.task);
	if (isRefused(t)) return t;
	const { cost } = intent;
	const { charge, facts } = t;
	const milestone = milestoneIn(ctx.ws, ctx.index, t.sym);
	const payment = !!charge && milestone && isRevenue(t.plan, facts.inForce);
	if (cost === null && (!charge || payment)) return noop('not-present');
	if (t.locks.charge) return lockRefusal(t.locks.charge, charge ? [charge.at] : t.at);
	if (cost === null) {
		if (!charge) return noop('not-present');
		const whole = milestone && !t.locks.account && isRevenue(t.plan, facts.inherited);
		return whole
			? finish(ctx, t, removeSites(ctx, t.sym, facts.own))
			: removeSites(ctx, t.sym, [charge]);
	}
	if (!AMOUNT.test(cost.amount)) return refused('invalid-value', t.at);
	if (!['onstart', 'onend', 'perday'].includes(cost.when)) return refused('invalid-value', t.at);
	if (milestone && cost.when === 'perday') return refused('milestone-per-day', t.at);
	if (payment) return refused('cost-other', [charge.at]);
	if (charge) {
		return sameAmount(ctx, charge, cost.amount, cost.when)
			? noop('already-set')
			: recharge(ctx, charge, cost.amount, cost.when);
	}
	const line = `charge ${cost.amount} ${cost.when}`;
	const income = isRevenue(t.plan, facts.inForce);
	if (income && (t.sets.length > 0 || !milestone))
		return refused('cost-other', idsAt(facts) ?? t.at);
	if (facts.inForce.length > 0 && !income) return finish(ctx, t, chargeOps(ctx, t.sym, [line]));
	const account = usual(ctx, t, 'cost');
	if (isRefused(account)) return account;
	const own = [`chargeset ${account.id}`, line];
	return finish(
		ctx,
		t,
		join(chargeOps(ctx, t.sym, income ? ['purge chargeset', ...own] : own), shield(ctx, t.sym)),
	);
}

const idsAt = (f: TaskFacts): SourceRange[] | null =>
	f.inForce.length > 0 ? f.inForce.map((s) => s.site.at) : null;

function join(...parts: Array<EditOp[] | Refused>): EditOp[] | Refused {
	const out: EditOp[] = [];
	for (const p of parts) {
		if (isRefused(p)) return p;
		out.push(...p);
	}
	return out;
}

function planSetPayment(ctx: EditContext, intent: IntentOf<'setPayment'>): IntentPlan {
	const t = targetOf(ctx, intent.task);
	if (isRefused(t)) return t;
	const { amount } = intent;
	const { charge, facts, sets, purges } = t;
	const income = isRevenue(t.plan, facts.inForce);
	if (amount === null) {
		if (!charge || !income) return noop('not-present');
		if (t.locks.charge) return lockRefusal(t.locks.charge, [charge.at]);
		if (sets.length === 0 || t.locks.account) return removeSites(ctx, t.sym, [charge]);
		const top = t.sym.parent === null;
		const back = top && t.plan.on ? usual(ctx, t, 'cost') : null;
		if (!back || isRefused(back) || !sets[0])
			return finish(ctx, t, removeSites(ctx, t.sym, [charge, ...sets, ...purges]));
		return finish(ctx, t, join(rewrite(ctx, sets[0], back.id), removeSites(ctx, t.sym, [charge])));
	}
	if (!AMOUNT.test(amount)) return refused('invalid-value', t.at);
	if (!milestoneIn(ctx.ws, ctx.index, t.sym)) return refused('not-a-milestone', t.at);
	if (t.locks.charge) return lockRefusal(t.locks.charge, charge ? [charge.at] : t.at);
	if (charge) {
		if (!income) return refused('cost-other', [charge.at]);
		// Whether it is paid at its start or its end is the same moment: the word stays.
		return sameAmount(ctx, charge, amount, charge.when)
			? noop('already-set')
			: rewrite(ctx, charge, amount);
	}
	const line = `charge ${amount} onstart`;
	if (income) return chargeOps(ctx, t.sym, [line]);
	if (t.locks.account) return lockRefusal(t.locks.account, t.at);
	const account = usual(ctx, t, 'revenue');
	if (isRefused(account)) return account;
	if (sets[0])
		return finish(ctx, t, join(rewrite(ctx, sets[0], account.id), chargeOps(ctx, t.sym, [line])));
	const lines = [`chargeset ${account.id}`, line];
	return finish(
		ctx,
		t,
		chargeOps(ctx, t.sym, facts.inForce.length > 0 ? ['purge chargeset', ...lines] : lines),
	);
}

function planSetTaskAccount(ctx: EditContext, intent: IntentOf<'setTaskAccount'>): IntentPlan {
	const t = targetOf(ctx, intent.task);
	if (isRefused(t)) return t;
	const { facts, sets, purges } = t;
	const { account } = intent;
	const own = [...purges, ...sets];
	const lock = t.locks.account;
	const above = idsOf(facts.inherited);
	if (account === null) {
		if (own.length === 0) return noop('not-present');
		if (lock) return lockRefusal(lock, t.at);
		return finish(ctx, t, join(removeSites(ctx, t.sym, own), arrive(ctx, t, above.length > 0)));
	}
	if (!t.plan.on) return refused('costs-off', t.at);
	const row = t.plan.byId.get(account);
	if (!row) return refused('unknown-target', t.at);
	if (row.group || row.people || sideOf(t.plan, account) === null)
		return refused('invalid-value', t.at);
	const now = idsOf(facts.inForce);
	if (now.length === 1 && now[0] === account && (sets.length > 0 || !lock))
		if (above.length !== 1 || above[0] !== account || own.length === 0) return noop('already-set');
	if (lock) return lockRefusal(lock, t.at);
	if (!readBefore(ctx, row.at, t.sym.decl.header)) return refused('reading-order', [row.at]);
	if (above.length === 1 && above[0] === account)
		return finish(ctx, t, join(removeSites(ctx, t.sym, own), arrive(ctx, t, true)));
	if (sets[0]) return finish(ctx, t, rewrite(ctx, sets[0], account));
	const line = `chargeset ${account}`;
	const purge = facts.inForce.length > 0 ? ['purge chargeset'] : [];
	return finish(ctx, t, join(accountOps(ctx, t.sym, [...purge, line]), arrive(ctx, t, true)));
}

/** `shield` when the task gets an account from now on and had none. */
const arrive = (ctx: EditContext, t: Target, has: boolean): EditOp[] | Refused =>
	has && t.facts.inForce.length === 0 ? shield(ctx, t.sym) : [];

export const COST_TASK_HANDLERS: {
	readonly setFixedCost: IntentHandler<'setFixedCost'>;
	readonly setPayment: IntentHandler<'setPayment'>;
	readonly setTaskAccount: IntentHandler<'setTaskAccount'>;
} = {
	setFixedCost: { plan: planSetFixedCost },
	setPayment: { plan: planSetPayment },
	setTaskAccount: { plan: planSetTaskAccount },
};
