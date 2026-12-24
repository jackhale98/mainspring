// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Writing `chargeset`, `purge chargeset` and `charge` in a task, for the cost intents (costs-task.ts,
 * costs-plan.ts) and the views' list of tasks left out (costs-read.ts).
 *
 * - **Accounts** (`accountOps`) go at the start of the task's body, so that everything in it gets them: above
 *   the first subtask and above the task's own charge, where TaskJuggler wants them.
 * - **Amounts** (`chargeOps`) go below the task's own statements about costs, else below its other
 *   statements, and always above the first subtask.
 * - Next to a macro call neither can stand: these statements are opaque to the grammar, which reads a call
 *   that follows as a part of them. The next place free of one is taken. A call that may declare a task or
 *   say something about costs is never passed.
 * - In a one-line body the lines are written on that line.
 * - `shield`: a task inside that sets its own account while nothing came from above needs a `purge
 *   chargeset` in front of it as soon as something does. TaskJuggler refuses the second one otherwise, or
 *   counts the task twice.
 */
import type { TjpFile } from '../document';
import type { SourceRange, TaskId, TaskSymbol } from '../index';
import { bodyOf, statementsIn } from '../tree';
import { costsOf, COST_KEYWORDS, type CostSite, type TaskCostsReader } from './costs-facts';
import { planCosts, type PlanCosts } from './costs-model';
import type { CostLock } from './costs-types';
import {
	fileText,
	insertStatement,
	lineStart,
	removeStatements,
	statementNode,
	type Placement,
} from './layout';
import { mayWrite } from './costs-macros';
import { listPlacement } from './lists';
import { reading } from './opaque-body';
import { fileOf } from './props';
import { checkOp } from './refuse';
import { MACRO_NODES, nextSignificant } from './refuse-macro';
import type { Edited } from './task-verify';
import { afterEdit } from './task-verify';
import {
	isRefused,
	refused,
	type EditContext,
	type EditOp,
	type Refused,
	type Span,
} from './types';
import { unwrap } from './unwrap';

export const AMOUNT = /^\d+(\.\d+)?$/;

/** The refusal for a form only the text can change. */
export const lockRefusal = (lock: CostLock, at: readonly SourceRange[]): Refused =>
	lock === 'macro'
		? refused('text-only', at, { textOnly: 'macro-call' })
		: refused('cost-form', at);

const within = (r: Span, o: Span): boolean => o.from <= r.from && r.to <= o.to;

/** Whether the body of a block is on one line. */
function oneLine(file: TjpFile, block: Span): boolean {
	const node = statementNode(file, block);
	const body = node && bodyOf(node);
	const text = fileText(file);
	return !!body && lineStart(text, body.from) === lineStart(text, body.to);
}

/** Whether a macro call follows the inserted text, which the last new statement would take in. */
function callFollows(file: TjpFile, ops: readonly EditOp[]): boolean {
	const at = ops.at(-1);
	const next = at && nextSignificant(file, at.to);
	return !!next && (MACRO_NODES.has(next.name) || next.parent?.name === 'MacroCallStatement');
}

/** `lines` at the first of `places` that is free. */
function insertAt(
	ctx: EditContext,
	block: SourceRange,
	lines: readonly string[],
	places: readonly Placement[],
): EditOp[] | Refused {
	const file = fileOf(ctx, block);
	if (isRefused(file)) return file;
	const text = lines.join(oneLine(file, block) ? ' ' : '\n');
	let first: Refused | null = null;
	for (const place of places) {
		const ops = insertStatement(file, block, text, place);
		if (isRefused(ops)) return ops;
		const bad = callFollows(file, ops)
			? refused('text-only', [block], { textOnly: 'macro-call' })
			: ops.map((op) => checkOp(ctx, op)).find((r) => r !== null);
		if (!bad) return ops;
		first ??= bad;
	}
	return first ?? refused('unsupported-form', [block]);
}

/** The statements of the body a cost statement may stand behind, in order. */
function passable(ctx: EditContext, block: SourceRange): Span[] {
	const file = ctx.ws.files.get(block.file);
	const node = file && statementNode(file, block);
	const body = node && bodyOf(node);
	const out: Span[] = [];
	for (const s of body ? statementsIn(body) : []) {
		if (s.name === 'TaskStatement') break;
		if (s.name === 'MacroCallStatement') {
			const call = { file: block.file, from: s.from, to: s.to };
			const words = ['task', ...COST_KEYWORDS];
			if (mayWrite(ctx.ws, ctx.index, [call], words).length > 0) break;
		}
		out.push({ from: s.from, to: s.to });
	}
	return out;
}

/** `lines` that set the task's account (module comment), below a `purge chargeset` it has. */
export function accountOps(
	ctx: EditContext,
	sym: TaskSymbol,
	lines: readonly string[],
): EditOp[] | Refused {
	const { block } = sym.decl;
	const own = costsOf(ctx.ws, ctx.index).own(sym);
	const purge = own.filter((s) => s.what === 'purge').at(-1);
	if (purge) return insertAt(ctx, blockOf(sym, purge.at), lines, [{ after: purge.at }]);
	const charge = own.find((s) => s.at.file === block.file && within(s.at, block));
	const free = passable(ctx, block).filter((s) => !charge || s.to <= charge.at.from);
	return insertAt(ctx, block, lines, ['start', ...free.map((s) => ({ after: s }))]);
}

/** The block of the task a statement is in: its declaration, or a `supplement`. */
function blockOf(sym: TaskSymbol, at: SourceRange): SourceRange {
	const all = [sym.decl.block, ...sym.supplements.map((s) => s.block)];
	return all.find((b) => b.file === at.file && within(at, b)) ?? sym.decl.block;
}

export function chargeOps(
	ctx: EditContext,
	sym: TaskSymbol,
	lines: readonly string[],
): EditOp[] | Refused {
	const last = costsOf(ctx.ws, ctx.index).own(sym).at(-1);
	if (last) return insertAt(ctx, blockOf(sym, last.at), lines, [{ after: last.at }]);
	const { block } = sym.decl;
	const file = fileOf(ctx, block);
	if (isRefused(file)) return file;
	const free = passable(ctx, block);
	return insertAt(ctx, block, lines, [
		listPlacement(file, block, 'complete'),
		...free.reverse().map((s) => ({ after: s })),
		'start',
	]);
}

/** Takes statements about costs out of a task, with the braces when nothing else is in them. */
export function removeSites(
	ctx: EditContext,
	sym: TaskSymbol,
	sites: readonly CostSite[],
): EditOp[] | Refused {
	const at = sites.map((s) => s.at);
	const { block } = sym.decl;
	const file = fileOf(ctx, block);
	if (isRefused(file)) return file;
	if (at.length > 0 && at.every((r) => r.file === block.file && within(r, block))) {
		const whole = unwrap(file, block, at);
		const ops = whole && reading(whole, at);
		if (ops && !ops.some((op) => checkOp(ctx, op))) return ops;
	}
	const out: EditOp[] = [];
	for (const path of new Set(at.map((r) => r.file))) {
		const f = ctx.ws.files.get(path);
		if (!f) return refused('unknown-target', at);
		const here = at.filter((r) => r.file === path).map((stmt) => ({ stmt }));
		out.push(...reading(removeStatements(f, here), at));
	}
	return out;
}

/** The tasks below `sym` that take the account it has, themselves included, in plan order. */
export function followers(costs: TaskCostsReader, sym: TaskSymbol): TaskSymbol[] {
	const out: TaskSymbol[] = [];
	const walk = (id: TaskId): void => {
		const child = costs.index.tasks.get(id);
		if (!child || costs.own(child).some((s) => s.what === 'purge')) return;
		out.push(child);
		if (!costs.own(child).some((s) => s.what === 'set')) child.children.forEach(walk);
	};
	sym.children.forEach(walk);
	return out;
}

/** `purge chargeset` for the tasks in `sym` that set an account where none came from above (module comment). */
export function shield(ctx: EditContext, sym: TaskSymbol): EditOp[] | Refused {
	const costs = costsOf(ctx.ws, ctx.index);
	const out: EditOp[] = [];
	for (const task of followers(costs, sym)) {
		const set = costs.own(task).find((s) => s.what === 'set');
		if (!set) continue;
		const ops = insertAt(ctx, blockOf(task, set.at), ['purge chargeset'], [{ before: set.at }]);
		if (isRefused(ops)) return ops;
		out.push(...ops);
	}
	return out;
}

/** What went wrong about costs in the tasks `ids` of the edited plan, that was not wrong before. */
export function costsBroken(
	ctx: EditContext,
	edited: Edited,
	ids: readonly TaskId[],
	map: (id: TaskId) => TaskId | null,
): Refused | null {
	const was = costsOf(ctx.ws, ctx.index);
	const now = costsOf(edited.snap, edited.index);
	const plan = planCosts(edited.snap, edited.index);
	const double = (p: PlanCosts, r: TaskCostsReader, sym: TaskSymbol | undefined): boolean => {
		const tops = sym
			? r.of(sym).inForce.map((s) => p.byId.get(s.site.ids[0] ?? '')?.top ?? s.site.ids[0])
			: [];
		return new Set(tops).size < tops.length;
	};
	const bare = (r: TaskCostsReader, sym: TaskSymbol | undefined): boolean => {
		const f = sym && r.of(sym);
		return !!f && f.inForce.length === 0 && f.own.some((s) => s.what === 'charge');
	};
	for (const id of ids) {
		const old = ctx.index.tasks.get(id);
		const to = map(id);
		const sym = to === null ? undefined : edited.index.tasks.get(to);
		if (!sym) continue;
		const at = old ? [old.decl.header] : [];
		if (now.of(sym).unknown && !(old && was.of(old).unknown))
			return refused('text-only', at, { textOnly: 'macro-call' });
		if (bare(now, sym) && !bare(was, old)) {
			const charge = old && was.own(old).find((s) => s.what === 'charge');
			return refused('charge-no-account', charge ? [charge.at] : at);
		}
		if (double(plan, now, sym) && !double(planCosts(ctx.ws, ctx.index), was, old))
			return refused('cost-form', at);
	}
	return null;
}

/** `costsBroken` for ops that leave every id as it is, or the ops. */
export function checked(
	ctx: EditContext,
	ops: EditOp[],
	ids: readonly TaskId[],
): EditOp[] | Refused {
	const bad = ops.map((op) => checkOp(ctx, op)).find((r) => r !== null);
	if (bad) return bad;
	const same = (id: TaskId): TaskId => id;
	return costsBroken(ctx, afterEdit(ctx, ops, same), ids, same) ?? ops;
}
