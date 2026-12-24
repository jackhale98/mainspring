// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setLinkEnds` (phase-5.md 5.4): which end of the predecessor a link binds to which end of the
 * successor. TaskJuggler has two statements, and each moves one end only (TaskScenario.rb Xref; every
 * form checked with native tj3):
 *
 * - `depends a` in the successor sets its **start**: after `a`'s end, or `depends a { onstart }`, after
 *   `a`'s start. The successor must be planned forwards (`onstart_wrong_direction`).
 * - `precedes b` in the predecessor sets its **end**: before `b`'s start, or `precedes b { onend }`,
 *   before `b`'s end. The predecessor must be planned backwards (`onend_wrong_direction`), which
 *   `precedes` makes it.
 *
 * So finish-to-start and start-to-start are `depends`, and finish-to-finish is written in the
 * **predecessor**, which TaskJuggler then plans backwards from the successor's end, as late as
 * possible. The successor no longer waits for it: without its `depends` it moves to its next anchor, a
 * date or another link, or else to the project start. Where the predecessor then does not fit before
 * the successor's end, the plan does not schedule; mostly only the schedule can tell. Start-to-finish
 * does not exist: `unsupported-form`.
 *
 * - The same statement keeps its item, and only `onstart` or `onend` changes. Between start and
 *   finish-to-finish the item moves to the other task, with its gap. A `precedes b` that is
 *   finish-to-start already stays.
 * - `conflicting-attribute` for a finish-to-finish from a predecessor with an `end` or `scheduling asap`
 *   of its own, or fixed by its own `start` (a milestone, or no size), which would win over the link; a
 *   `start` of its group does not. Also to a successor without a length that keeps no anchor: it would
 *   end at the project start, before which nothing fits.
 * - `conflicting-attribute` where the result is an error TaskJuggler gives for the text alone: a
 *   direction, a link twice, a task with a start, an end and a size, or with recorded work planned
 *   backwards, one that waits on itself (dep-anchors.ts). `cycle` for a new loop, also of tasks that
 *   each wait for the other's dates (dep-waits.ts).
 * - Not refused, as only the schedule can tell: TaskJuggler starts the successor of an `onstart` where
 *   it first puts its predecessor. When the people of one with an effort are not free just then, it
 *   starts later, and TaskJuggler gives an error for the link (`task_pred_before`).
 * - `inherited` for a link of a parent's list, `conflicting-attribute` for another scenario's,
 *   `unknown-target` for no link; `unsupported-form` for one written in both tasks, or with a comment
 *   where the item has to move.
 *
 * Lazy: importing this module registers the intent.
 */
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import { lastSite, type DependencySite, type SymbolIndex, type TaskId } from '../index';
import { statementsIn } from '../tree';
import { addHandlers } from './apply';
import { planned } from './bookings-direction';
import { dependentsOf, isUnderspecified } from './dep-anchors';
import {
	depOnEnd,
	graphLoops,
	itemNode,
	ownAlapBefore,
	stateReader,
	topScenario,
	type TaskState,
} from './dep-graph';
import { orphanDeps } from './dep-orphans';
import { waitsForItself } from './dep-waits';
import { addToBody, dropFromBody } from './deps-gap';
import {
	inheritedItems,
	inheritedLink,
	isAncestor,
	linkItems,
	linkTasks,
	unprefixed,
} from './deps-links';
import { fileText, replaceSpan } from './layout';
import { appendOrInsert, removeItems } from './lists';
import { hasComment } from './opaque-body';
import { subtree, taskRefText } from './refs';
import { checkAnchors } from './task-semantics';
import { afterEdit } from './task-verify';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
	type SourceRange,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

const ENDS: Readonly<Record<string, 'onstart' | 'onend'>> = {
	OnstartStatement: 'onstart',
	OnendStatement: 'onend',
};

interface Item {
	readonly dep: DependencySite;
	readonly file: TjpFile;
	readonly node: SyntaxNode;
}

const statements = (node: SyntaxNode): SyntaxNode[] => {
	const body = node.getChild('Body');
	return body ? statementsIn(body) : [];
};

/** Makes an item bind to `end` of the other task; `byDefault` when it does without a word. */
function bind({ file, node }: Item, end: 'onstart' | 'onend', byDefault: boolean): EditOp[] {
	const all = statements(node).filter((s) => ENDS[s.name]);
	const wrong = all.filter((s) => ENDS[s.name] !== end);
	if (byDefault || wrong.length < all.length) return dropFromBody(file, node, wrong);
	const last = wrong.pop();
	if (!last) return [addToBody(file, node, end)];
	return [
		...(wrong.length > 0 ? dropFromBody(file, node, wrong, true) : []),
		replaceSpan(file, last, end),
	];
}

/** Takes the item out of its task and writes it, with its gap, in the other one. */
function move(ctx: EditContext, { dep, file, node }: Item, end: 'onstart' | 'onend' | null) {
	const { index, ws } = ctx;
	const { pred, succ } = dep as { pred: TaskId; succ: TaskId };
	if (hasComment(ctx, dep.item)) return refused('unsupported-form', [dep.item]);
	const text = fileText(file);
	const options = [
		...(end ? [end] : []),
		...statements(node)
			.filter((s) => !ENDS[s.name])
			.map((s) => text.slice(s.from, s.to).replace(/\s+/g, ' ')),
	];
	const [form, owner, other] =
		dep.form === 'depends'
			? (['precedes', pred, succ] as const)
			: (['depends', succ, pred] as const);
	const sym = index.tasks.get(owner);
	if (!sym) return refused('unknown-target');
	const last = lastSite(sym.attrs, form, null, index.scenarios[0]?.id ?? null);
	const ref = taskRefText(owner, other) + (options.length > 0 ? ` { ${options.join(' ')} }` : '');
	const added = appendOrInsert(
		(p) => ws.files.get(p),
		last?.statement ?? null,
		sym.decl.block,
		form,
		ref,
	);
	if (isRefused(added)) return added;
	const alap = form === 'depends' ? ownAlapBefore(ws, index, owner, added.at) : null;
	if (alap) return refused('conflicting-attribute', [alap.statement]);
	const gone = removeItems(file, dep.statement, [dep.item]);
	return isRefused(gone) ? gone : [...gone, ...added.ops];
}

const scenariosOf = ({ index }: EditContext): string[] =>
	index.scenarios.length > 0 ? index.scenarios.map((s) => s.id) : [topScenario(index)];

const twice = (list: TaskState['depends']): boolean =>
	new Set(list.map((d) => d.target)).size < list.length;

/** What TaskJuggler refuses of a task by its text alone (module comment). */
function wrong(ctx: EditContext, id: TaskId, scenario: string, st: TaskState): boolean {
	const sym = ctx.index.tasks.get(id);
	if (!sym) return false;
	if (st.forward ? st.precedes.some((d) => d.onEnd) : st.depends.some((d) => !d.onEnd)) return true;
	if (twice(st.depends) || twice(st.precedes)) return true;
	if (sym.children.length > 0) return false;
	const both =
		(st.start && st.end) ||
		(st.forward ? st.end && st.depends.length > 0 : st.start && st.precedes.length > 0);
	if (st.sizing && both && !sym.attrs.some((a) => a.keyword === 'scheduled')) return true;
	const booked = ctx.index.bookings.some((b) => b.task === id);
	return (
		(booked && !planned(ctx, sym, scenario, st)) ||
		isUnderspecified(st, dependentsOf(ctx.ws, ctx.index, id))
	);
}

type States = ReturnType<typeof stateReader>;

/** Whether a task and all below it have no length and nothing to wait for (module comment). */
function endsAtProjectStart(index: SymbolIndex, state: States, id: TaskId): boolean {
	const sym = index.tasks.get(id);
	const st = state(id).state;
	if (!sym || !st.forward || st.start || st.end || st.booking) return false;
	if (st.depends.length > 0 || st.precedes.length > 0 || (st.sizing && !st.milestone)) return false;
	return sym.children.every((c) => endsAtProjectStart(index, state, c));
}

/** The errors of the module comment that the edit brings in. */
function check(
	ctx: EditContext,
	ops: readonly EditOp[],
	ends: readonly [succ: TaskId, pred: TaskId],
	at: readonly SourceRange[],
	finish: boolean,
): Refused | null {
	const edited = afterEdit(ctx, ops, (id) => id);
	const now: EditContext = { ws: edited.snap, index: edited.index, opts: ctx.opts };
	const was = graphLoops(ctx.ws, ctx.index);
	for (const [sc, l] of graphLoops(now.ws, now.index))
		if ((l.loop && !was.get(sc)?.loop) || (l.cycle && !was.get(sc)?.cycle))
			return refused('cycle', at);
	const ids = [...new Set(ends.flatMap((id) => subtree(ctx.index, 'task', id)))];
	for (const sc of scenariosOf(ctx)) {
		if (waitsForItself(now, sc, ends) && !waitsForItself(ctx, sc, ends))
			return refused('cycle', at);
		const before = stateReader(ctx.ws, ctx.index, sc);
		const after = stateReader(now.ws, now.index, sc);
		for (const id of ids)
			if (wrong(now, id, sc, after(id).state) && !wrong(ctx, id, sc, before(id).state))
				return refused('conflicting-attribute', [ctx.index.tasks.get(id)?.decl.header ?? at[0]!]);
		// A `start` of a group holds for what is in it.
		const groups = [...now.index.tasks.keys()].filter((id) => isAncestor(now.index, id, ends[0]));
		if (
			finish &&
			endsAtProjectStart(now.index, after, ends[0]) &&
			!groups.some((id) => after(id).state.start)
		)
			return refused('conflicting-attribute', at.slice(0, 1));
	}
	return checkAnchors(
		ctx,
		edited,
		ids.map((id) => [id, id] as const),
		at,
	);
}

/** Links of unnamed tasks below `owner`, who would take the new item and have it twice. */
function unnamedTwice(ctx: EditContext, owner: TaskId, other: TaskId, form: string): SourceRange[] {
	return orphanDeps(ctx.ws, ctx.index)
		.filter((o) => o.form === form && o.target === other && o.within !== null)
		.filter((o) => o.within === owner || isAncestor(ctx.index, owner, o.within as TaskId))
		.map((o) => o.site.item);
}

export function planSetLinkEnds(ctx: EditContext, intent: IntentOf<'setLinkEnds'>): IntentPlan {
	const { index, ws } = ctx;
	const tasks = linkTasks(ctx, intent.task, intent.target);
	if (isRefused(tasks)) return tasks;
	const { succ, pred } = tasks;
	const heads = [succ.decl.header, pred.decl.header];
	const all = linkItems(index, succ.id, pred.id);
	const plain = all.filter((d) => unprefixed(index, d.scenario));
	const at = all.map((d) => d.item);
	const dep = plain[0];
	if (!dep) {
		if (all.length > 0) return refused('conflicting-attribute', at);
		return inheritedLink(ctx, succ.id, pred.id)
			? refused('inherited', inheritedItems(index, succ.id, pred.id))
			: refused('unknown-target', heads);
	}
	if (plain.length > 1) return refused('unsupported-form', at);
	const finish = intent.to === 'end';
	if (finish && intent.from === 'start') return refused('unsupported-form', at);
	const file = ws.files.get(dep.item.file);
	const node = itemNode(ws, dep.item.file, dep.item);
	if (!file || !node) return refused('unknown-target', at);
	if (dep.textOnly) return refused('text-only', at, { textOnly: dep.textOnly.reason });

	const item: Item = { dep, file, node };
	const depends = dep.form === 'depends';
	const onEnd = depOnEnd(ws, dep);
	// What the link is now: `depends` binds the successor's start, `precedes { onend }` its end.
	const from = depends && !onEnd ? 'start' : 'end';
	if (from === intent.from && finish === (!depends && onEnd)) return noop('already-set');
	if (finish) {
		const byStart = scenariosOf(ctx).some((sc) => {
			const st = stateReader(ws, index, sc)(pred.id).state;
			return st.start && pred.children.length === 0 && (st.milestone || !st.sizing);
		});
		const fixed = pred.attrs.filter(
			(a) =>
				a.keyword === 'end' ||
				(byStart && a.keyword === 'start') ||
				(a.keyword === 'scheduling' &&
					a.parsed?.kind === 'scheduling' &&
					a.parsed.value === 'asap'),
		);
		if (fixed.length > 0)
			return refused(
				'conflicting-attribute',
				fixed.map((a) => a.statement),
			);
	}
	let ops: EditOp[] | Refused;
	if (depends === finish) {
		// The item moves: to `precedes` for a finish, to `depends` for a start.
		if (all.length > 1) return refused('conflicting-attribute', at);
		const [owner, other, form] = finish
			? ([pred.id, succ.id, 'precedes'] as const)
			: ([succ.id, pred.id, 'depends'] as const);
		const orphans = unnamedTwice(ctx, owner, other, form);
		if (orphans.length > 0) return refused('conflicting-attribute', orphans);
		ops = move(ctx, item, finish ? 'onend' : intent.from === 'start' ? 'onstart' : null);
	} else if (finish) ops = bind(item, 'onend', false);
	else ops = bind(item, intent.from === 'start' ? 'onstart' : 'onend', intent.from === 'end');
	if (isRefused(ops)) return ops;
	return check(ctx, ops, [succ.id, pred.id], heads, finish) ?? ops;
}

addHandlers({ setLinkEnds: { plan: planSetLinkEnds } }, lateEditNames);
