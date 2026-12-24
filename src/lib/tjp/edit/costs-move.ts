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
 * - An account that is declared below the new place is `unfixable-reference`.
 * - Where a macro or a statement for another scenario has a say in what comes from above, at the old place or
 *   the new one, the move is `cost-hidden`, unless the very same statements hold at both. One in the moved
 *   task itself goes along with it and does what it did, as long as what comes from above is the same: that
 *   is written in front of it. Only where that cannot be written is it `cost-hidden` too.
 * - The same while costs are off: the accounts stay in the text, and turning on uses them again.
 *
 * `moveToFile` leaves a task in its group, and is refused where a `chargeset` of the group is read between
 * the two places (file-move-order.ts), so its accounts cannot change.
 *
 * The lines are worked out on the edited plan and put into the text the move inserts.
 */
import type { SourceRange, TaskId, TaskSymbol } from '../index';
import { COSTS, hasCostText } from './costs-hook';
import { costsOf, sameSets, setText, type CostSite, type TaskFacts } from './costs-facts';
import { firstUsable, planCosts } from './costs-model';
import { startOps } from './costs-read';
import { accountOps, costsBroken, removeSites, shield } from './costs-write';
import { fileText, insertStatement } from './layout';
import { readBefore } from './props';
import { subtree } from './refs';
import { afterEdit, type Edited } from './task-verify';
import { isRefused, refused, type EditContext, type EditOp, type Refused } from './types';

const rangeText = (ws: EditContext['ws'], r: SourceRange): string =>
	ws.files.get(r.file)?.text.sliceString(r.from, r.to) ?? '';

/** The ops on the edited plan, in the moved text: null when nothing is to be done. */
function changes(
	ctx: EditContext,
	next: EditContext,
	old: TaskSymbol,
	now: TaskSymbol,
	map: (id: TaskId) => TaskId | null,
): EditOp[] | Refused | null {
	const costs = costsOf(ctx.ws, ctx.index);
	const was = costs.of(old);
	const is = costsOf(next.ws, next.index).of(now);
	const self = costs.hidden(old).length > 0;
	const [first] = is.own.filter((s) => s.what !== 'charge');
	// Its own account in front of everything: what comes from above does not matter.
	if (first?.what === 'purge' && !self && is.own.some((s) => s.what === 'set')) return null;
	if (was.above.unknown || is.above.unknown) {
		const said = (c: EditContext, f: TaskFacts, id: (id: TaskId) => TaskId | null): string =>
			JSON.stringify(f.above.trace.map((t) => [id(t.from), rangeText(c.ws, t.at)]));
		return said(ctx, was, map) === said(next, is, (id) => id) ? null : refused('cost-hidden');
	}
	const had = was.inherited;
	const has = is.inherited;
	if (first?.what === 'purge' && !self) return null;
	if (had.length === 0) {
		if (has.length === 0) {
			const plan = planCosts(next.ws, next.index);
			if (!plan.on || now.parent !== null || old.parent === null) return null;
			const account = firstUsable(next.ws, plan, plan.on.cost, now.decl.header);
			return account && startOps(next, now.id, account.id);
		}
		const hides = (id: TaskId): boolean => {
			const sym = ctx.index.tasks.get(id);
			return !!sym && costs.hidden(sym).length > 0;
		};
		if (subtree(ctx.index, 'task', old.id).some(hides)) return refused('cost-hidden');
		if (!first) return shield(next, now);
		const sets = is.own.filter((s) => s.what === 'set');
		const own = sets.map((site) => ({ from: now.id, site }));
		if (sameSets({ ws: next.ws, sets: own }, { ws: next.ws, sets: has }))
			return removeSites(next, now, sets);
		return purgeBefore(next, now, first);
	}
	if (sameSets({ ws: ctx.ws, sets: had }, { ws: next.ws, sets: has })) return null;
	if (self && is.own.some((s) => s.what === 'purge')) return refused('cost-hidden');
	const plan = planCosts(next.ws, next.index);
	for (const id of had.flatMap((s) => s.site.ids)) {
		const account = plan.byId.get(id);
		if (account && readBefore(next, account.at, now.decl.header)) continue;
		return refused('unfixable-reference');
	}
	const lines = had.map((s) => `chargeset ${setText(ctx.ws, s.site)}`);
	return accountOps(next, now, has.length > 0 ? ['purge chargeset', ...lines] : lines);
}

function purgeBefore(next: EditContext, now: TaskSymbol, site: CostSite): EditOp[] | Refused {
	const file = next.ws.files.get(site.at.file);
	const { block } = now.decl;
	if (!file || block.file !== file.path || site.at.from < block.from || block.to < site.at.to)
		return refused('cost-form');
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
	if (map(task) === task) return ops;
	if (!hasCostText(ctx.index) && !planCosts(ctx.ws, ctx.index).on) return ops;
	const edited = afterEdit(ctx, ops, map);
	const old = ctx.index.tasks.get(task);
	const now = edited.index.tasks.get(map(task) ?? '');
	if (!old || !now) return ops;
	const next: EditContext = { ws: edited.snap, index: edited.index, opts: ctx.opts };
	const extra = changes(ctx, next, old, now, map);
	// Its places are in the edited plan, which nobody sees.
	if (isRefused(extra)) return { ...extra, at: [old.decl.header] };
	const out = extra && extra.length > 0 ? spliced(ops, edited, now, extra) : ops;
	if (!out) return refused('cost-form', [old.decl.header]);
	const last = out === ops ? edited : afterEdit(ctx, out, map);
	return costsBroken(ctx, last, subtree(ctx.index, 'task', task), map) ?? out;
};
