// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setCustomAttr` (phase-5.md 5.4): sets or removes a custom attribute of a task or a person, an
 * attribute the plan declares itself with `extend` in the project header. The grammar leaves both
 * statements opaque; their form is read here and in index/custom-value.ts, so their ops name them
 * in `EditOp.opaque`.
 *
 * - The last own statement is rewritten (TaskJuggler takes the last), only where the value differs:
 *   the string, the number or date, the label. Quote style and spelling stay when they already mean
 *   the new value (noop `already-set`). Without one, the statement goes first in the declaration's
 *   body, after the custom attributes that already lead it, so before any child, which matters for
 *   an attribute declared with `inherit`.
 * - `value: null` removes every own statement with its line: `inherited` when there is none and an
 *   attribute declared with `inherit` comes from the parent, else noop `not-present`.
 * - `undeclared-attribute` when nothing declares it and `declare` is not given; `declared-otherwise`
 *   and the header: custom-declare.ts. Values: custom-text.ts. `invalid-value` when `declare` is not
 *   for this attribute and type.
 * - A statement or header written with a macro is `text-only`; a macro call in the body that may
 *   write the attribute is `macro-in-body`; a statement of an unknown form is `unsupported-form`.
 */
import type { TjpFile } from '../document';
import type { AttrSite, ResourceSymbol, SourceRange, TaskSymbol } from '../index';
import { readCustom, type CustomParts } from '../index/custom-value';
import { bodyOf, statementsIn } from '../tree';
import { parseString, printStringPreferring } from '../values';
import type { IntentHandler } from './apply';
import { customDeclared, declareCustom } from './custom-declare';
import {
	checkCustomDate,
	checkCustomValue,
	customStatement,
	quoted,
	type CheckedValue,
} from './custom-text';
import {
	fileText,
	insertStatement,
	isBlankChar,
	replaceSpan,
	replaceValue,
	statementNode,
	type Placement,
} from './layout';
import { checkBodyMacros } from './lists';
import { fileOf, inheritedSites, ownSites, pointOf, removeSites, resourceOf } from './props';
import { inheritedSites as inheritedByTask, taskOf } from './task-attrs-checks';
import {
	isNoop,
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
	type Span,
} from './types';

/** After the custom attributes that lead the body, else first in it. */
function firstPlace(file: TjpFile, block: Span): Placement {
	const node = statementNode(file, block);
	const body = node && bodyOf(node);
	let last: Span | null = null;
	for (const s of body ? statementsIn(body) : []) {
		if (s.name !== 'ExtensionStatement') break;
		last = { from: s.from, to: s.to };
	}
	return last ? { after: last } : 'start';
}

const inside = (outer: Span, r: Span): boolean => outer.from <= r.from && r.to <= outer.to;

/** Rewrites a string token to `next` in its quote style; null when it says so already. */
export function replaceString(file: TjpFile, token: Span, next: string): EditOp | null | Refused {
	const at = [{ file: file.path, ...token }];
	const written = parseString(file.text.sliceString(token.from, token.to));
	if (!written.ok) return refused('unsupported-form', at);
	if (written.value === next) return null;
	const printed = printStringPreferring(next, written.style === 'cut' ? 'double' : written.style);
	if (!printed.ok || printed.value.startsWith('-8<-')) return refused('unsafe-text', at);
	return replaceSpan(file, token, printed.value);
}

/** The label's change: rewritten, added after the URL, or taken away with its braces. */
function labelOp(file: TjpFile, p: CustomParts, next: string | null): EditOp | null | Refused {
	const { body, label } = p;
	if (next === null) {
		if (!body || !label) return null;
		const text = fileText(file);
		let from = body.from;
		while (isBlankChar(text[from - 1])) from--;
		return replaceSpan(file, { from, to: body.to }, '');
	}
	if (label) return replaceString(file, label.at, next);
	const printed = quoted(next, [{ file: file.path, ...p.token }]);
	if (isRefused(printed)) return printed;
	if (!body)
		return replaceSpan(file, { from: p.token.to, to: p.token.to }, ` { label ${printed} }`);
	const open = body.from + 1;
	const gap = /\s/.test(fileText(file)[open] ?? '') ? '' : ' ';
	return replaceSpan(file, { from: open, to: open }, ` label ${printed}${gap}`);
}

function rewrite(ctx: EditContext, site: AttrSite, v: CheckedValue): IntentPlan {
	const at = [site.statement];
	const file = fileOf(ctx, site.statement);
	if (isRefused(file)) return file;
	const opaque = [site.statement];
	const node = statementNode(file, site.statement);
	const parts = node && readCustom(node, fileText(file));
	if (!parts || (parts.kind === 'string') !== (v.kind === 'string')) {
		const macro = ctx.index
			.textOnly(file.path)
			.find((t) => t.reason !== 'opaque' && inside(site.statement, t.at));
		return macro
			? refused('text-only', [macro.at], { textOnly: macro.reason })
			: refused('unsupported-form', at);
	}
	const found: Array<EditOp | null | Refused> = [];
	if (v.kind === 'string') {
		found.push(replaceString(file, parts.token, v.text), labelOp(file, parts, v.label));
	} else {
		const op = replaceValue(file, parts.token, v.value);
		found.push(isNoop(op) ? null : op);
	}
	const ops: EditOp[] = [];
	for (const op of found) {
		if (isRefused(op)) return op;
		if (op) ops.push({ ...op, opaque });
	}
	const date = checkCustomDate(ctx, site.keyword, v, site.statement, at);
	return date ?? (ops.length > 0 ? ops : noop('already-set'));
}

function insert(
	ctx: EditContext,
	block: SourceRange,
	attr: string,
	v: CheckedValue,
	at: readonly SourceRange[],
): IntentPlan {
	const file = fileOf(ctx, block);
	if (isRefused(file)) return file;
	const text = customStatement(attr, v, at);
	if (isRefused(text)) return text;
	const select = { from: attr.length + 1, to: text.length };
	const ops = insertStatement(file, block, text, firstPlace(file, block), { select });
	if (isRefused(ops)) return ops;
	return checkCustomDate(ctx, attr, v, pointOf(ops) ?? block, at) ?? ops;
}

function remove(
	ctx: EditContext,
	sym: { kind: 'task'; sym: TaskSymbol } | { kind: 'resource'; sym: ResourceSymbol },
	attr: string,
	own: readonly AttrSite[],
): IntentPlan {
	if (own.length > 0) {
		const ops = removeSites(ctx, own);
		if (isRefused(ops)) return ops;
		return ops.map((op) => ({
			...op,
			opaque: own.map((s) => s.statement).filter((s) => s.file === op.file),
		}));
	}
	const inherit = ctx.index.customAttributes.some(
		(a) => a.scope === sym.kind && a.id === attr && a.inherit,
	);
	const up = !inherit
		? []
		: sym.kind === 'task'
			? inheritedByTask(ctx, sym.sym, attr)
			: inheritedSites(ctx, sym.sym, attr);
	return up.length > 0
		? refused(
				'inherited',
				up.map((s) => s.statement),
			)
		: noop('not-present');
}

export function planSetCustomAttr(ctx: EditContext, intent: IntentOf<'setCustomAttr'>): IntentPlan {
	const { kind, id, attr, value, declare } = intent;
	const sym = kind === 'task' ? taskOf(ctx, id) : resourceOf(ctx, id);
	if (isRefused(sym)) return sym;
	const at = [sym.decl.header];
	const declared = customDeclared(ctx, kind, attr, value?.type ?? null);
	if (isRefused(declared)) return declared;
	const hidden = checkBodyMacros(ctx.ws, ctx.index, sym, [attr]);
	if (hidden) return hidden;
	// `purge Issue` empties what the text above it says.
	const purge = sym.attrs.filter((a) => a.keyword === 'purge');
	if (purge.length > 0)
		return refused(
			'unsupported-form',
			purge.map((a) => a.statement),
		);
	const own = ownSites(ctx.index, sym.attrs, attr);
	if (value === null) {
		const of = kind === 'task' ? { kind, sym: sym as TaskSymbol } : { kind, sym };
		return remove(ctx, of, attr, own);
	}
	if (declare && (declare.id !== attr || declare.type !== value.type))
		return refused('invalid-value', at);
	if (!declared && !declare) return refused('undeclared-attribute', at);
	const v = checkCustomValue(value, at);
	if (isRefused(v)) return v;
	const last = own[own.length - 1];
	const plan = last ? rewrite(ctx, last, v) : insert(ctx, sym.decl.block, attr, v, at);
	if (isRefused(plan) || declared || !declare) return plan;
	const header = declareCustom(ctx, kind, [declare]);
	if (isRefused(header)) return header;
	return isNoop(plan) ? header : [...plan, ...header];
}

export const CUSTOM_ATTR_HANDLERS: {
	readonly setCustomAttr: IntentHandler<'setCustomAttr'>;
} = {
	setCustomAttr: { plan: planSetCustomAttr, sameInEveryVisit: true },
};
