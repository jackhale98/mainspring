// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The plan's shifts and who is on them, for the shift intents (shifts.ts) and for a view. The grammar
 * leaves both statements opaque and the index keeps no shifts, so they are read here.
 */
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import type { AttrSite, ResourceSymbol, SourceRange } from '../index';
import { bodyOf, statementKeyword, statementsIn } from '../tree';
import { parseInterval, parseString, resolveInterval } from '../values';
import { fileText } from './layout';
import { readable } from './opaque-body';
import { readBefore, resourceAncestors, resourceOf } from './props';
import { topStatements } from './top-level';
import { isRefused, refused, type EditContext, type Refused } from './types';

type Reads = Pick<EditContext, 'ws' | 'index'>;

/** `shift` for a person's assignments is the old spelling. */
export const KEYWORDS: ReadonlySet<string> = new Set(['shifts', 'shift']);

/** A declared shift. */
export interface ShiftDecl {
	readonly id: string;
	readonly name: string | null;
	readonly at: SourceRange;
}

/** The plan's shifts, in reading order. */
export function shiftsOf({ ws, index }: Reads): ShiftDecl[] {
	const out: ShiftDecl[] = [];
	const add = (file: TjpFile, s: SyntaxNode): void => {
		const text = fileText(file);
		const id = s.getChild('Identifier');
		const name = s.getChild('String');
		if (id) {
			const read = name && parseString(text.slice(name.from, name.to));
			out.push({
				id: text.slice(id.from, id.to),
				name: read?.ok ? read.value : null,
				at: { file: file.path, from: s.from, to: s.to },
			});
		}
		const body = bodyOf(s);
		for (const c of body ? statementsIn(body) : [])
			if (statementKeyword(c, text) === 'shift') add(file, c);
	};
	for (const at of topStatements({ ws, index, opts: {} }, 'shift')) {
		const file = ws.files.get(at.file);
		const node = file && statementsIn(file.tree.topNode).find((s) => s.from === at.from);
		if (file && node) add(file, node);
	}
	return out;
}

/** One `early 2026-03-02 - 2026-03-07` of a `shifts` list. */
export interface Item {
	readonly shift: string;
	readonly at: SourceRange;
	readonly statement: SourceRange;
	/** Epoch seconds, end exclusive; the whole project where no dates are written. */
	readonly start: number;
	readonly end: number;
}

/** The items of a `shifts` statement, or a refusal where they cannot be read. */
export function itemsOf(ctx: EditContext, statement: SourceRange): Item[] | Refused {
	const node = readable(ctx, statement);
	if (isRefused(node)) return node;
	const text = ctx.ws.files.get(statement.file)?.text.toString() ?? '';
	const c = ctx.index.contextAt(statement.file, statement.from);
	const groups: SyntaxNode[][] = [[]];
	const head = node.getChild('Keyword');
	for (let n = head?.nextSibling ?? null; n; n = n.nextSibling) {
		if (n.name === 'Comma') groups.push([]);
		else if (!n.name.endsWith('Comment')) groups[groups.length - 1]?.push(n);
	}
	const out: Item[] = [];
	for (const [id, ...rest] of groups) {
		const last = rest[rest.length - 1] ?? id;
		if (!id || !last) return refused('unsupported-form', [statement]);
		const at = { file: statement.file, from: id.from, to: last.to };
		const base = { shift: text.slice(id.from, id.to), at, statement };
		const first = rest[0];
		if (!first) {
			out.push({ ...base, start: c.start ?? -Infinity, end: c.end ?? Infinity });
			continue;
		}
		const iv = parseInterval(text.slice(first.from, last.to));
		const r = iv.ok && !c.unknown.has('zone') ? resolveInterval(iv.value, c) : null;
		if (!iv.ok || !r?.ok) return refused('unsupported-form', [at]);
		out.push({ ...base, start: r.value[0], end: r.value[1] });
	}
	return out;
}

/** The items of several statements. */
export function allItems(ctx: EditContext, sites: readonly AttrSite[]): Item[] | Refused {
	const out: Item[] = [];
	for (const s of sites) {
		const items = itemsOf(ctx, s.statement);
		if (isRefused(items)) return items;
		out.push(...items);
	}
	return out;
}

/** The `shifts` a resource gets from the groups above it: what they say before it is declared. */
export const fromGroups = (ctx: EditContext, sym: ResourceSymbol): AttrSite[] =>
	resourceAncestors(ctx, sym).flatMap(({ res, before }) =>
		res.attrs.filter((a) => KEYWORDS.has(a.keyword) && readBefore(ctx, a.statement, before)),
	);

/** A person's assignment, for a view. */
export interface AssignedShift {
	readonly shift: string;
	/** Epoch seconds, end exclusive; infinite where the plan's dates are not known. */
	readonly start: number;
	readonly end: number;
	/** It comes from a group above. */
	readonly inherited: boolean;
	/** The scenario it is written for; null for all. */
	readonly scenario: string | null;
	readonly at: SourceRange;
}

/** A person's shifts, their groups' first; null when a macro writes them. */
export function assignedShifts(
	{ ws, index }: Reads,
	resource: string,
): readonly AssignedShift[] | null {
	const ctx = { ws, index, opts: {} };
	const sym = resourceOf(ctx, resource);
	if (isRefused(sym)) return null;
	const own = sym.attrs.filter((a) => KEYWORDS.has(a.keyword));
	const up = fromGroups(ctx, sym);
	const out: AssignedShift[] = [];
	for (const site of [...up, ...own]) {
		const items = itemsOf(ctx, site.statement);
		if (isRefused(items)) return null;
		for (const { shift, start, end, at } of items)
			out.push({ shift, start, end, at, scenario: site.scenario, inherited: up.includes(site) });
	}
	return out;
}
