// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the intents of phase-5.md 5.4, release 6, share (allocation-options.ts, limits.ts, shifts.ts):
 * the statements they edit (`limits`, `shifts`, the options of an allocated person) are opaque to the
 * grammar, so each reads them itself and names them in `EditOp.opaque`.
 *
 * - `readable`: a macro or a syntax error inside a statement makes what it says unknown.
 * - `insertOwn`: a new `limits` or `shifts` statement goes into the declaration. TaskJuggler takes
 *   neither once a task has subtasks, nor `shifts` once a resource has members (`checkContainer`), and
 *   a member takes its group's when it is declared; so it goes above the first child. It also goes
 *   above the first statement of another scenario, which a plain one read later would overwrite.
 * - `uncovered`: taking that later plain one away makes the other scenario's hold.
 */
import type { SyntaxNode } from '@lezer/common';
import type { AttrSite, PropertyKind, ResourceSymbol, SourceRange, TaskSymbol } from '../index';
import { bodyOf, statementKeyword, statementsIn } from '../tree';
import { fileText, insertStatement, rankOf, statementNode, type Placement } from './layout';
import { listPlacement } from './lists';
import { fileOf, pointOf, readBefore } from './props';
import { errorInside } from './refuse';
import { isRefused, refused, type EditContext, type EditOp, type Refused } from './types';

const inside = (r: SourceRange, o: SourceRange): boolean =>
	r.file === o.file && o.from <= r.from && r.to <= o.to;

/** The statement at `at`, when nothing in it hides what it says (module comment). */
export function readable(ctx: EditContext, at: SourceRange): SyntaxNode | Refused {
	const file = fileOf(ctx, at);
	if (isRefused(file)) return file;
	const macro = ctx.index
		.textOnly(at.file)
		.find((t) => t.reason !== 'opaque' && t.at.from < at.to && at.from < t.at.to);
	if (macro)
		return refused(macro.reason === 'syntax-error' ? 'syntax-error' : 'text-only', [macro.at], {
			textOnly: macro.reason,
		});
	const node = statementNode(file, at);
	if (!node) return refused('unknown-target', [at]);
	return errorInside(file, node) ? refused('syntax-error', [at]) : node;
}

/** The ops of an edit that reads `sites` itself. */
export const reading = (ops: readonly EditOp[], sites: readonly SourceRange[]): EditOp[] =>
	ops.map((op) => ({ ...op, opaque: sites.filter((s) => s.file === op.file) }));

/** Whether a range of text holds a comment. */
export const hasComment = (ctx: EditContext, at: SourceRange): boolean =>
	/#|\/[/*]/.test(ctx.ws.files.get(at.file)?.text.sliceString(at.from, at.to) ?? '');

/** The statements of another scenario that would hold once `gone` go and `left` stay. */
export const uncovered = (
	ctx: EditContext,
	others: readonly AttrSite[],
	gone: readonly SourceRange[],
	left: readonly SourceRange[],
): SourceRange[] =>
	others
		.map((s) => s.statement)
		.filter(
			(s) => gone.some((g) => readBefore(ctx, s, g)) && !left.some((l) => readBefore(ctx, s, l)),
		);

/** The first of `sym`'s children read before `at`, or null. */
export function childBefore(
	ctx: EditContext,
	kind: PropertyKind,
	sym: TaskSymbol | ResourceSymbol,
	at: SourceRange,
): SourceRange | null {
	const table = kind === 'task' ? ctx.index.tasks : ctx.index.resources;
	const heads = [
		...sym.children.flatMap((id) => table.get(id)?.decl.header ?? []),
		...ctx.index.unresolved
			.filter((u) => u.kind === kind && u.parent === sym.id)
			.map((u) => u.decl.header),
	];
	return heads.find((h) => readBefore(ctx, h, at)) ?? null;
}

/** By the place of `workinghours`, but above the first member. */
function resourcePlace(text: string, body: SyntaxNode | null): Placement {
	const stmts = body ? statementsIn(body) : [];
	const first = stmts.findIndex((s) => s.name === 'ResourceStatement');
	const rank = rankOf('resource', 'workinghours') ?? 0;
	const later = stmts.slice(first).some((s) => {
		const r = rankOf('resource', statementKeyword(s, text) ?? '');
		return r !== null && r <= rank;
	});
	const child = stmts[first];
	return child && later
		? { before: { from: child.from, to: child.to } }
		: { scope: 'resource', keyword: 'workinghours' };
}

/** Inserts `text` (keyword first) into the declaration of `sym` (module comment). */
export function insertOwn(
	ctx: EditContext,
	kind: PropertyKind,
	sym: TaskSymbol | ResourceSymbol,
	text: string,
	others: readonly AttrSite[],
): EditOp[] | Refused {
	const { block } = sym.decl;
	const file = fileOf(ctx, block);
	if (isRefused(file)) return file;
	const node = statementNode(file, block);
	const place =
		kind === 'task'
			? listPlacement(file, block, 'allocate')
			: resourcePlace(fileText(file), node && bodyOf(node));
	let ops = insertStatement(file, block, text, place);
	if (isRefused(ops)) return ops;
	const first = others.find((s) => inside(s.statement, block))?.statement;
	const at = pointOf(ops);
	if (first && at && at.from > first.from)
		ops = insertStatement(file, block, text, { before: first });
	if (isRefused(ops)) return ops;
	const child = childBefore(ctx, kind, sym, pointOf(ops) ?? block);
	return child ? refused('unsupported-form', [child]) : ops;
}
