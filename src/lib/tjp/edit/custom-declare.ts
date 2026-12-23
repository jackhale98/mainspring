// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Declaring custom attributes in the project header (`extend task { reference Issue "Issue" }`),
 * for the intents that write their values (custom-attr.ts, task-add-custom.ts).
 *
 * - `customDeclared`: whether an attribute is declared, or `declared-otherwise` when it has another
 *   type or a value for each scenario (`scenariospecific`), which these intents do not write.
 * - `declareCustom`: the ops that declare the missing ones. TaskJuggler rebuilds its parser after
 *   every `extend` statement (TjpSyntaxRules.rb:3243), so they join the last `extend` of their kind
 *   that can be edited, in the header or in a file included there. Without one, a new statement goes
 *   after the header's last `extend`, else at its end (a header without a body gets one).
 * - TaskJuggler refuses an attribute declared twice, so a macro call that may declare one of them (in
 *   the header, an `extend` or a file included in the header) is `macro-in-body`, an include in the
 *   header whose name is a macro is `text-only`, and an `extend`
 *   whose kind or attribute id is a macro is `text-only`. A header written with macros is `text-only`.
 */
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import { isRecoveryStatement, MACRO_TOKENS } from '../grammar/parser';
import type { PropertyKind, SourceRange } from '../index';
import { bodyOf, statementHead, statementKeyword, statementsIn } from '../tree';
import { quoted } from './custom-text';
import { fileText, insertStatement, statementNode, type Placement } from './layout';
import { checkBodyMacros } from './lists';
import { projectOf } from './project';
import { fileOf } from './props';
import { checkOps, checkSafeText } from './refuse';
import {
	isRefused,
	refused,
	type CustomDecl,
	type EditContext,
	type EditOp,
	type Refused,
	type Span,
} from './types';

/** An attribute id: an identifier with a capital first letter (rule_extendId). */
const ATTR_ID = /^[A-Z]\w*$/;

/** Whether `attr` is declared for `kind` (module comment); `type` null: any type. */
export function customDeclared(
	ctx: EditContext,
	kind: PropertyKind,
	attr: string,
	type: CustomDecl['type'] | null,
): boolean | Refused {
	const all = ctx.index.customAttributes.filter((a) => a.scope === kind && a.id === attr);
	const other = all.filter((a) => a.scenarioSpecific || (type !== null && a.type !== type));
	if (other.length > 0)
		return refused(
			'declared-otherwise',
			other.map((a) => a.statement),
		);
	return all.length > 0;
}

/** What a macro that declares an attribute has in it, when the id is not (`${ref} Issue "Issue"`). */
const DECLARING = ['extend', 'include', 'date', 'number', 'reference', 'richtext', 'text'];

interface Extend {
	readonly file: TjpFile;
	readonly stmt: SyntaxNode;
	/** `task` or `resource`. */
	readonly kind: string;
}

const isMacro = (n: SyntaxNode | null | undefined): boolean => !!n && MACRO_TOKENS.has(n.name);

/** The header's own body, last, and the files included in it. */
export function headerBodies(
	ctx: EditContext,
	block: SourceRange,
): Array<{ file: TjpFile; body: SyntaxNode }> | Refused {
	const bodies: Array<{ file: TjpFile; body: SyntaxNode }> = [];
	const main = fileOf(ctx, block);
	if (isRefused(main)) return main;
	const own = statementNode(main, block);
	const body = own && bodyOf(own);
	for (const path of new Set(ctx.index.visits.map((v) => v.file))) {
		const file = ctx.ws.files.get(path);
		if (file?.top === 'project') bodies.push({ file, body: file.tree.topNode });
	}
	if (body) bodies.push({ file: main, body });
	return bodies;
}

/** `text-only` at the includes in the header whose file is not known: it may declare anything. */
export function unreadIncludes(ctx: EditContext): Refused | null {
	const unread = ctx.ws.includes.edges.filter(
		(e) => e.top === 'project' && (e.problem === 'macro-path' || e.problem === 'no-name'),
	);
	return unread.length > 0
		? refused(
				'text-only',
				unread.map((e) => e.site),
				{ textOnly: 'macro-call' },
			)
		: null;
}

/** The `extend` statements of the header, and the macro calls that may declare more. */
function readHeader(
	ctx: EditContext,
	block: SourceRange,
): { extend: Extend[]; calls: SourceRange[] } | Refused {
	const extend: Extend[] = [];
	const calls: SourceRange[] = [];
	const bodies = headerBodies(ctx, block);
	if (isRefused(bodies)) return bodies;
	const call = (file: TjpFile, s: SyntaxNode): boolean => {
		if (s.name !== 'MacroCallStatement' || isRecoveryStatement(s)) return false;
		calls.push({ file: file.path, from: s.from, to: s.to });
		return true;
	};
	for (const { file, body } of bodies) {
		for (const stmt of statementsIn(body)) {
			if (call(file, stmt) || statementKeyword(stmt, fileText(file)) !== 'extend') continue;
			const kind = statementHead(stmt)?.nextSibling;
			const inner = bodyOf(stmt);
			const attrs = inner ? statementsIn(inner).filter((s) => !call(file, s)) : [];
			const named = [kind, ...attrs.map((s) => statementHead(s)?.nextSibling)].find(isMacro);
			if (named)
				return refused('text-only', [{ file: file.path, from: named.from, to: named.to }], {
					textOnly: 'macro-call',
				});
			if (kind) extend.push({ file, stmt, kind: fileText(file).slice(kind.from, kind.to) });
		}
	}
	return { extend, calls };
}

/** One edit declares the attributes, not what they select: the value stays the selection. */
const unselected = (ops: readonly EditOp[], opaque: readonly Span[] = []): EditOp[] =>
	ops.map(({ file, from, to, insert, element }) => ({ file, from, to, insert, element, opaque }));

/** The ops that declare `decls` for `kind` (module comment); none for an empty list. */
export function declareCustom(
	ctx: EditContext,
	kind: PropertyKind,
	decls: readonly CustomDecl[],
): readonly EditOp[] | Refused {
	if (decls.length === 0) return [];
	const p = projectOf(ctx);
	if (isRefused(p)) return p;
	const at = [p.decl.header];
	const lines: string[] = [];
	for (const d of decls) {
		if (!ATTR_ID.test(d.id)) return refused('invalid-value', at);
		const name = checkSafeText(d.name, at) ?? quoted(d.name, at);
		if (isRefused(name)) return name;
		lines.push(`${d.type} ${d.id} ${name}`);
	}
	const header = readHeader(ctx, p.decl.block);
	if (isRefused(header)) return header;
	const unread = unreadIncludes(ctx);
	if (unread) return unread;
	const words = [...DECLARING, ...decls.map((d) => d.id)];
	const hidden = checkBodyMacros(ctx.ws, ctx.index, { bodyMacroCalls: header.calls }, words);
	if (hidden) return hidden;
	for (const { file, stmt, kind: of } of [...header.extend].reverse()) {
		if (of !== kind) continue;
		const ops = insertStatement(file, stmt, lines.join('\n'), 'end');
		if (isRefused(ops)) continue;
		const joined = unselected(ops, [{ from: stmt.from, to: stmt.to }]);
		if (!checkOps(ctx, joined)) return joined;
	}
	const file = fileOf(ctx, p.decl.block);
	if (isRefused(file)) return file;
	const last = header.extend.filter((e) => e.stmt.parent?.name === 'Body').pop()?.stmt;
	const place: Placement = last ? { after: { from: last.from, to: last.to } } : 'end';
	const inner = lines.length === 1 ? ` ${lines.join('')} ` : `\n\t${lines.join('\n\t')}\n`;
	const ops = insertStatement(file, p.decl.block, `extend ${kind} {${inner}}`, place);
	return isRefused(ops) ? ops : unselected(ops);
}
