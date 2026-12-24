// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `moveToFile` (phase-4.md 38, "Move to file…"; user, 2026-12-22): moves a task's or a person's
 * declaration, with everything in it and its comments, into another file of the plan. Its id, its
 * parent and every reference stay as they are; only where the text stands changes.
 *
 * Where it goes in a file the plan reads already, the first of these that is not refused:
 * - a declaration at the top level: after the last one of its kind at the file's top level, else
 *   (a person) before the file's first task, else at the end of the file;
 * - one inside another: at the end of a block of its parent in that file (the parent's own, or a
 *   `supplement` of it), else in a new `supplement task <parent> { … }` (or `supplement resource`),
 *   which is TaskJuggler's own way to split a task over files, after the last block of its kind,
 *   else at the end.
 * A `supplement` that holds nothing else and has no comment above it goes when its block leaves.
 *
 * A file nothing includes yet (a new one: the caller adds it first, `Workspace.addFile`) must be
 * blank, and the same edit writes its `include` line: in the block's own place when the block is at
 * the top level, so the plan is read in exactly the same order, else right after the top-level
 * statement the block was in, with a supplement in the new file.
 *
 * Text: re-indented for its place, with the destination's unit and line breaks (task-text.ts); a
 * blank or unindented file takes the source's.
 *
 * Answers: noop `already-set` when the declaration is in that file; `unknown-target` for a file
 * that is not in the workspace; `invalid-value` for one that is neither the entry nor a `.tji`;
 * `unsupported-form` for a file read inside the project header, before it, or under a task,
 * resource or account prefix, and for a file that is not included and not blank; `reading-order` and
 * `unfixable-reference` by file-move-order.ts and the re-index check (task-verify.ts); `text-only`
 * for a declaration a macro writes. A file read in several include visits is `shared-declaration`.
 */
import { lateEditNames } from '../../strings-edit-names';
import { visitsOf, type IncludeVisit } from '../../workspace/includes';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { TjpFile } from '../document';
import type { ResourceSymbol, SourceRange, TaskSymbol } from '../index';
import { bodyOf, statementsIn } from '../tree';
import { addHandlers, type IntentHandler } from './apply';
import { checkReadingOrder, type PropertyKind } from './file-move-order';
import { checkHiddenIncludes, includeStatement } from './include-add';
import {
	blankLineBefore,
	fileText,
	indentUnit,
	insertStatement,
	lineBreakNear,
	removeStatements,
	replaceSpan,
	statementNode,
	type LineBreak,
	type Placement,
	type Removal,
} from './layout';
import { subtree } from './refs';
import { checkOps } from './refuse';
import { baseIndent, insertBlock, type Destination } from './task-place';
import { checkEdited } from './task-semantics';
import { movedText } from './task-text';
import { blockStart, commentsAfter, overlap } from './task-tree-plan';
import { afterEdit, verifyTree } from './task-verify';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Span,
} from './types';

type Sym = TaskSymbol | ResourceSymbol;

interface Move {
	readonly kind: PropertyKind;
	readonly sym: Sym;
	/** The declaration it is in, or null at the top of the tree. */
	readonly parent: Sym | null;
	readonly ids: readonly string[];
	readonly src: TjpFile;
	/** The declaration with its comments above and on its last line. */
	readonly span: Span;
}

/** Whether a statement declares or supplements something of `kind`. */
function isOf(file: TjpFile, node: ReturnType<typeof statementNode>, kind: PropertyKind): boolean {
	if (!node) return false;
	if (node.name === (kind === 'task' ? 'TaskStatement' : 'ResourceStatement')) return true;
	if (node.name !== 'SupplementStatement') return false;
	const text = fileText(file).slice(node.from, node.to);
	return new RegExp(`^supplement\\s+${kind}\\b`).test(text);
}

const HAS_BREAK = /[\r\n]/;
/** Nothing but blanks and line breaks. */
const isEmpty = (text: string): boolean => text.trim() === '';

/** The text to insert at `base`, and where the declaration's header is in it. */
function textFor(
	m: Move,
	base: string,
	unit: string,
	eol: LineBreak,
	wrap: string | null,
): { text: string; select: Span } {
	const inner = wrap === null ? base : base + unit;
	const mt = movedText(
		m.src,
		m.sym.decl.block,
		m.span.from,
		{ base: inner, unit, eol },
		[],
		m.span.to,
	);
	const length = Math.max(0, m.sym.decl.header.to - m.sym.decl.block.from);
	if (wrap === null)
		return { text: mt.text, select: { from: mt.blockAt, to: mt.blockAt + length } };
	const head = `supplement ${m.kind} ${wrap} {${eol}${inner}`;
	const at = head.length + mt.blockAt;
	return { text: `${head}${mt.text}${eol}${base}}`, select: { from: at, to: at + length } };
}

/** The file's own indent unit and line break, or the source's where it has none. */
function styleOf(file: TjpFile, src: TjpFile): { unit: string; eol: LineBreak } {
	const text = fileText(file);
	return {
		unit: /^[ \t]+\S/m.test(text) ? indentUnit(file) : indentUnit(src),
		eol: lineBreakNear(HAS_BREAK.test(text) ? text : fileText(src), 0),
	};
}

interface Candidate {
	readonly dest: Destination;
	/** The parent to supplement around the block, or null. */
	readonly wrap: string | null;
	/** Where the block is then read. */
	readonly pos: number;
}

/** The places of the module comment in a file the plan reads, best first. */
function candidates(m: Move, file: TjpFile): Candidate[] {
	const { sym, kind } = m;
	const style = styleOf(file, m.src);
	const text = fileText(file);
	const at = (
		owner: Span | null,
		place: Placement,
		pos: number,
		blank: Destination['blank'],
		wrap: string | null,
	): Candidate => ({
		dest: { file, owner, place, base: baseIndent(file, owner), ...style, blank },
		wrap,
		pos,
	});
	const multi = HAS_BREAK.test(fileText(m.src).slice(m.span.from, m.span.to));
	const out: Candidate[] = [];
	const top = statementsIn(file.tree.topNode);
	if (sym.parent !== null) {
		const own = m.parent ? [m.parent.decl, ...m.parent.supplements] : [];
		for (const { block: b } of own) {
			if (b.file !== file.path) continue;
			const node = statementNode(file, b);
			const body = node ? bodyOf(node) : null;
			const last = body
				? statementsIn(body)
						.filter((s) => isOf(file, s, kind))
						.at(-1)
				: undefined;
			const place: Placement = last ? { after: { from: last.from, to: last.to } } : 'end';
			const blank = last && blankLineBefore(file, last) ? 'before' : null;
			out.push(at(b, place, last?.to ?? b.to, blank, null));
		}
	}
	const wrap = sym.parent;
	const same = top.filter((s) => isOf(file, s, kind));
	const last = same.at(-1);
	if (last) {
		const spaced = blankLineBefore(file, last) || (same.length === 1 && (multi || wrap !== null));
		out.push(at(null, { after: last }, last.to, spaced ? 'before' : null, wrap));
	}
	if (kind === 'resource') {
		const task = top.find((s) => isOf(file, s, 'task'));
		if (task) out.push(at(null, { before: task }, task.from, 'after', wrap));
	}
	if (last !== top.at(-1) || !last) {
		out.push(at(null, 'end', text.length, isEmpty(text) ? null : 'before', wrap));
	}
	return out;
}

/**
 * The ops that take the block out: with the `supplement` around it when that holds nothing else
 * and has no comment of its own.
 */
function cutOps(m: Move): EditOp[] {
	const { src, sym, span } = m;
	const text = fileText(src);
	const own: Removal = {
		stmt: { from: sym.decl.block.from, to: span.to },
		leading: sym.decl.leadingComments,
		block: true,
	};
	const body = statementNode(src, sym.decl.block)?.parent;
	const outer = body?.name === 'Body' ? body.parent : null;
	if (!body || outer?.name !== 'SupplementStatement') return removeStatements(src, [own]);
	const site = m.parent?.supplements.find((s) => s.block.from === outer.from);
	const bare =
		site !== undefined &&
		!site.leadingComments &&
		!/#|\/\*|\/\//.test(text.slice(outer.from, body.from)) &&
		isEmpty(text.slice(body.from + 1, span.from)) &&
		isEmpty(text.slice(span.to, body.to - 1)) &&
		commentsAfter(src, outer.to) === outer.to;
	const whole: Removal = { stmt: { from: outer.from, to: outer.to }, leading: null, block: true };
	return removeStatements(src, [bare ? whole : own]);
}

/** Checks the ops as a whole: the pipeline, then the re-index check on the edited workspace. */
function verified(ctx: EditContext, m: Move, ops: EditOp[]): IntentPlan {
	const bad = overlap(ops) ?? checkOps(ctx, ops);
	if (bad) return bad;
	const map = (id: string): string => id;
	const edited = afterEdit(ctx, ops, map);
	const at = [m.sym.decl.block];
	const { id, parent } = m.sym;
	const order = m.kind === 'task' ? { order: { id, parent, children: [] } } : {};
	// A supplement that goes with its last block no longer names the parent.
	const supplements = m.parent?.supplements ?? [];
	const dropped = (r: SourceRange): boolean =>
		supplements.some(
			(x) =>
				x.block.file === r.file &&
				x.header.from <= r.from &&
				r.to <= x.header.to &&
				ops.some((o) => o.file === r.file && o.from <= x.block.from && x.block.to <= o.to),
		);
	const tree = verifyTree(ctx, edited, { map, dropped, ...order }, 'unfixable-reference', at);
	if (tree) return tree;
	// verifyTree compares tasks; the people keep their ids and groups too.
	for (const [rid, r] of ctx.index.resources) {
		const now = edited.index.resources.get(rid);
		if (now ? now.parent !== r.parent : r.idSource === 'text' && !r.expandedOnly) {
			return refused('unfixable-reference', at);
		}
	}
	if (m.kind === 'resource') return ops;
	const touched = parent === null ? [] : [parent];
	return checkEdited(ctx, edited, { moved: m.ids, touched, map, at }) ?? ops;
}

/** Into a file the plan reads: the first place that is not refused, else the first refusal. */
function intoRead(ctx: EditContext, m: Move, file: TjpFile): IntentPlan {
	let first: IntentPlan | null = null;
	for (const c of candidates(m, file)) {
		const { dest } = c;
		const pos = { file: file.path, from: c.pos };
		const early = checkReadingOrder(ctx, m.kind, m.sym, m.ids, pos);
		let plan: IntentPlan;
		if (early) plan = early;
		else {
			const t = textFor(m, dest.base, dest.unit, dest.eol, c.wrap);
			const ins = isEmpty(fileText(file))
				? blankFile(file, t, dest.eol)
				: insertBlock(dest, t.text, t.select);
			plan = isRefused(ins) ? ins : verified(ctx, m, [...ins, ...cutOps(m)]);
		}
		if (!isRefused(plan)) return plan;
		first ??= plan;
	}
	return first ?? refused('unsupported-form', [m.sym.decl.header]);
}

/** The first text of a file that holds none (its blank lines stay above). */
function blankFile(file: TjpFile, t: { text: string; select: Span }, eol: LineBreak): EditOp[] {
	const old = fileText(file);
	const at = { from: 0, to: old.length };
	return [{ file: file.path, ...at, insert: t.text + eol, element: at, select: t.select }];
}

/** Into a blank file nothing includes: the block and the include line (module comment). */
function intoNew(ctx: EditContext, m: Move, file: TjpFile): IntentPlan {
	const { src, sym } = m;
	if (!isEmpty(fileText(file))) return refused('unsupported-form', [sym.decl.header]);
	const hidden = checkHiddenIncludes(ctx.ws);
	if (hidden) return hidden;
	const include = includeStatement(ctx.ws, src.path, file.path);
	if (isRefused(include)) return include;
	const { unit, eol } = styleOf(file, src);
	const node = statementNode(src, sym.decl.block);
	if (!node) return refused('unknown-target', [sym.decl.block]);
	if (node.parent?.type.isTop) {
		const t = textFor(m, '', unit, eol, null);
		const line = replaceSpan(src, m.span, include);
		return verified(ctx, m, [...blankFile(file, t, eol), line]);
	}
	if (sym.parent === null) return refused('unsupported-form', [sym.decl.header]);
	let top = node;
	while (top.parent && !top.parent.type.isTop) top = top.parent;
	const after = { from: top.from, to: top.to };
	const early = checkReadingOrder(ctx, m.kind, sym, m.ids, { file: src.path, from: top.to });
	if (early) return early;
	const line = insertStatement(src, null, include, { after });
	if (isRefused(line)) return line;
	const t = textFor(m, '', unit, eol, sym.parent);
	const own: Removal = {
		stmt: { from: sym.decl.block.from, to: m.span.to },
		leading: sym.decl.leadingComments,
		block: true,
	};
	return verified(ctx, m, [
		...blankFile(file, t, eol),
		...line.map(({ select: _, ...op }) => op),
		...removeStatements(src, [own]),
	]);
}

/** Whether an include on the visit's chain has an `accountprefix`, which the include graph leaves out. */
function underAccount(ws: WorkspaceSnapshot, visit: IncludeVisit): boolean {
	const graph = ws.includes;
	for (let v: IncludeVisit | undefined = visit; v;) {
		const site = v.edge === null ? undefined : graph.edges[v.edge]?.site;
		const file = site && ws.files.get(site.file);
		if (site && file && /\baccountprefix\b/.test(fileText(file).slice(site.from, site.to)))
			return true;
		v = v.parent === null ? undefined : graph.visits[v.parent];
	}
	return false;
}

export function planMoveToFile(ctx: EditContext, intent: IntentOf<'moveToFile'>): IntentPlan {
	const { kind } = intent;
	const table: ReadonlyMap<string, Sym> = kind === 'task' ? ctx.index.tasks : ctx.index.resources;
	const sym = table.get(intent.id);
	const file = ctx.ws.files.get(intent.file);
	if (!sym || !file) return refused('unknown-target');
	if (sym.expandedOnly)
		return refused('text-only', [sym.decl.block], { textOnly: 'expanded-only' });
	if (sym.decl.block.file === file.path) return noop('already-set');
	const src = ctx.ws.files.get(sym.decl.block.file);
	if (!src) return refused('unknown-target');
	const at: SourceRange[] = [sym.decl.header];
	if (file.path !== ctx.ws.entry && !file.path.endsWith('.tji'))
		return refused('invalid-value', at);
	const m: Move = {
		kind,
		sym,
		parent: sym.parent === null ? null : (table.get(sym.parent) ?? null),
		ids: subtree(ctx.index, kind, sym.id),
		src,
		span: { from: blockStart(sym), to: commentsAfter(src, sym.decl.block.to) },
	};
	const visits = visitsOf(ctx.ws.includes, file.path);
	if (visits.length === 0) return intoNew(ctx, m, file);
	for (const v of visits) {
		const prefixed =
			v.taskPrefix !== null ||
			v.resourcePrefix !== null ||
			v.taskPrefixUnknown ||
			v.resourcePrefixUnknown;
		if (v.top !== 'global' || prefixed || underAccount(ctx.ws, v))
			return refused('unsupported-form', at);
	}
	return intoRead(ctx, m, file);
}

export const FILE_MOVE_HANDLERS: { readonly moveToFile: IntentHandler<'moveToFile'> } = {
	moveToFile: { plan: planMoveToFile, sameInEveryVisit: false },
};

addHandlers(FILE_MOVE_HANDLERS, lateEditNames);
