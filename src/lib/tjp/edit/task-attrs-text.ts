// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The text changes of the task attribute intents, for the plain statements (task-attrs.ts) and the
 * prefixed ones (task-attrs-scenario.ts): a value or a size criterion rewritten in place, and
 * statements removed with their lines.
 */
import type { AttrSite, SourceRange } from '../index';
import { statementHead } from '../tree';
import { printValue, type TypedValue } from '../values';
import { removeStatements, replaceSpan, replaceValue, statementNode, type Removal } from './layout';
import { fileOf, macroWritten } from './task-attrs-checks';
import { checkAttrValue } from './task-attrs-value';
import {
	isRefused,
	refused,
	type EditContext,
	type EditOp,
	type IntentPlan,
	type Refused,
} from './types';

/** Where the last op of an insertion is read, as a point. */
export function pointOf(ops: readonly EditOp[]): SourceRange | null {
	const last = ops[ops.length - 1];
	return last ? { file: last.file, from: last.from, to: last.from } : null;
}

/** Removes sites with their lines, file by file. */
export function removeSites(ctx: EditContext, sites: readonly AttrSite[]): EditOp[] | Refused {
	const byFile = new Map<string, Removal[]>();
	for (const s of sites) {
		const list = byFile.get(s.statement.file) ?? [];
		list.push({ stmt: s.statement });
		byFile.set(s.statement.file, list);
	}
	const out: EditOp[] = [];
	for (const [path, list] of byFile) {
		const file = ctx.ws.files.get(path);
		if (!file) return refused('unknown-target');
		out.push(...removeStatements(file, list));
	}
	return out;
}

/** The canonical text of a value, or null when it has none. */
export function printed(v: TypedValue): string | null {
	const p = printValue(v);
	return p.ok ? p.value : null;
}

/** Rewrites a site's value to `v`, checked at the site. */
export function rewriteValue(
	ctx: EditContext,
	site: AttrSite,
	keyword: string,
	v: TypedValue,
): IntentPlan {
	const at = [site.value ?? site.statement];
	const written = macroWritten([site]);
	if (written) return written;
	if (!site.value) return refused('unsupported-form', at);
	const file = fileOf(ctx, site.value);
	if (isRefused(file)) return file;
	const op = replaceValue(file, site.value, v);
	if ('status' in op) return op;
	return checkAttrValue(ctx, keyword, v, site.value, at) ?? [op];
}

/** Makes the last of a task's sizes `attr v`, a prefix kept, and removes the others. */
export function rewriteSize(
	ctx: EditContext,
	sizing: readonly AttrSite[],
	attr: string,
	v: TypedValue,
): IntentPlan {
	const last = sizing[sizing.length - 1];
	if (!last) return refused('unknown-target');
	const at = [last.statement];
	const file = fileOf(ctx, last.statement);
	if (isRefused(file)) return file;
	const node = statementNode(file, last.statement);
	const kw = node && statementHead(node);
	const value = printed(v);
	if (!kw || !last.value || value === null) return refused('unsupported-form', at);
	const text = `${attr} ${value}`;
	const op = replaceSpan(file, { from: kw.from, to: last.value.to }, text, {
		select: { from: attr.length + 1, to: text.length },
	});
	const others = removeSites(ctx, sizing.slice(0, -1));
	if (isRefused(others)) return others;
	return checkAttrValue(ctx, attr, v, last.value, at) ?? [op, ...others];
}
