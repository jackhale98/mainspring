// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What `addTask` and `moveTask` do for costs (`COSTS`, costs-hook.ts). A `chargeset` is passed down, so a
 * task that changes its group could change its account, or have none. A move changes no amount:
 *
 * - The accounts the task had from above go along: `chargeset` at its start, with `purge chargeset` before it
 *   where the new group sets another one. Where the new group sets the same ones, nothing is written.
 * - An account of its own that the new group sets too is taken out, since it is then inherited; any other gets
 *   `purge chargeset` in front of it. TaskJuggler refuses two under one top-level account.
 * - A task that had no account takes the one of its new group. Those inside it that have their own keep it
 *   (`shield`). At the top level it gets the first cost account, as a new task there does while costs are on.
 * - An account that is declared below the new place is `unfixable-reference`. Where a macro or another
 *   scenario's statement hides what the task has or would get, nothing is added, and the check of every
 *   move (task-semantics.ts `checkEdited`) decides.
 *
 * `moveToFile` leaves a task in its group, and is refused where a `chargeset` of the group is read between
 * the two places (file-move-order.ts), so its accounts cannot change.
 *
 * The lines are worked out on the edited plan and put into the text the move inserts.
 */
import type { TaskSymbol } from '../index';
import { COSTS } from './costs-hook';
import { costsOf, firstUsable, planCosts, sameSets, setText, type CostSite } from './costs-model';
import { startOps } from './costs-read';
import { accountOps, costsBroken, removeSites, shield } from './costs-write';
import { fileText, insertStatement } from './layout';
import { readBefore } from './props';
import { subtree } from './refs';
import { afterEdit, type Edited } from './task-verify';
import { isRefused, refused, type EditContext, type EditOp, type Refused } from './types';

/** The ops on the edited plan, in the moved text: null when nothing is to be done. */
function changes(
	ctx: EditContext,
	next: EditContext,
	old: TaskSymbol,
	now: TaskSymbol,
): EditOp[] | Refused | null {
	const was = costsOf(ctx.ws, ctx.index).of(old);
	const is = costsOf(next.ws, next.index).of(now);
	if (was.unknown || is.unknown) return null;
	const had = was.inherited;
	const has = is.inherited;
	const [first] = is.own.filter((s) => s.what !== 'charge');
	if (first?.what === 'purge') return null;
	if (had.length === 0) {
		if (has.length === 0) {
			const plan = planCosts(next.ws, next.index);
			if (!plan.on || now.parent !== null || old.parent === null) return null;
			const account = firstUsable(next.ws, plan, plan.on.cost, now.decl.header);
			return account && startOps(next, now.id, account.id);
		}
		if (!first) return shield(next, now);
		const sets = is.own.filter((s) => s.what === 'set');
		const own = sets.map((site) => ({ from: now.id, site }));
		if (sameSets({ ws: next.ws, sets: own }, { ws: next.ws, sets: has }))
			return removeSites(next, now, sets);
		return purgeBefore(next, now, first);
	}
	if (sameSets({ ws: ctx.ws, sets: had }, { ws: next.ws, sets: has })) return null;
	const plan = planCosts(next.ws, next.index);
	for (const id of had.flatMap((s) => s.site.ids)) {
		const account = plan.byId.get(id);
		if (account && readBefore(next, account.at, now.decl.header)) continue;
		return refused('unfixable-reference', [old.decl.header]);
	}
	const lines = had.map((s) => `chargeset ${setText(ctx.ws, s.site)}`);
	return accountOps(next, now, has.length > 0 ? ['purge chargeset', ...lines] : lines);
}

function purgeBefore(
	next: EditContext,
	now: TaskSymbol,
	site: CostSite,
): EditOp[] | Refused | null {
	const file = next.ws.files.get(site.at.file);
	const { block } = now.decl;
	if (!file || block.file !== file.path || site.at.from < block.from || block.to < site.at.to)
		return null;
	return insertStatement(file, block, 'purge chargeset', { before: site.at });
}

/** `extra`, made on the edited plan, inside the text that `ops` inserts; null when one is outside it. */
function spliced(
	ops: readonly EditOp[],
	edited: Edited,
	now: TaskSymbol,
	extra: readonly EditOp[],
) {
	const { block, header } = now.decl;
	const file = edited.snap.files.get(block.file);
	const head = file ? fileText(file).slice(block.from, header.to) : '';
	const i = ops.findIndex(
		(o) => o.file === block.file && o.select && o.insert.slice(o.select.from, o.select.to) === head,
	);
	const op = ops[i];
	if (!op?.select) return null;
	const shift = op.select.from - block.from;
	let { insert } = op;
	let { from, to } = op.select;
	for (const x of [...extra].reverse().sort((a, b) => b.from - a.from || b.to - a.to)) {
		if (x.file !== block.file) return null;
		if (x.from + shift < 0 || x.to + shift > op.insert.length) return null;
		insert = insert.slice(0, x.from + shift) + x.insert + insert.slice(x.to + shift);
		if (x.to <= header.from) {
			from += x.insert.length - (x.to - x.from);
			to += x.insert.length - (x.to - x.from);
		}
	}
	return ops.map((o, k) => (k === i ? { ...o, insert, select: { from, to } } : o));
}

COSTS.added = (ctx, at) => {
	const plan = planCosts(ctx.ws, ctx.index);
	const account = plan.on && firstUsable(ctx.ws, plan, plan.on.cost, at);
	return account ? [`chargeset ${account.id}`] : [];
};

COSTS.moved = (ctx, ops, task, map) => {
	if (planCosts(ctx.ws, ctx.index).accounts.length === 0 || map(task) === task) return ops;
	const edited = afterEdit(ctx, ops, map);
	const old = ctx.index.tasks.get(task);
	const now = edited.index.tasks.get(map(task) ?? '');
	if (!old || !now) return ops;
	const next: EditContext = { ws: edited.snap, index: edited.index, opts: ctx.opts };
	const extra = changes(ctx, next, old, now);
	if (isRefused(extra)) return extra;
	const out = extra && extra.length > 0 ? spliced(ops, edited, now, extra) : ops;
	if (!out) return ops;
	const last = out === ops ? edited : afterEdit(ctx, out, map);
	return costsBroken(ctx, last, subtree(ctx.index, 'task', task), map) ?? out;
};
