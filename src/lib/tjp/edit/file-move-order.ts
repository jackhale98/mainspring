// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the reading order decides for `moveToFile` (file-move.ts). TaskJuggler reads a plan once,
 * from top to bottom, with every included file at its include statement, and a declaration takes
 * what is in force at that moment (`inheritAttributes` runs when a task or resource is created). So
 * a block that is read at another moment can mean something else although its text, its parent and
 * its ids are the same. `checkReadingOrder` refuses such a move:
 *
 * - `reading-order`, at the statements that would apply differently, when one of them is read
 *   between the old place and the new one:
 *   - for a person at the top level: `leaves`, `vacation`, `limits`, `rate` ("for all subsequently
 *     defined resources"); for a task at the top level: `projectid`;
 *   - for a task or person inside another: an attribute of the parent that is passed on (`allocate`,
 *     `priority`, `depends`, ...; `start` and `end` too, which set the direction a child inherits).
 *     An attribute not known to stay with the parent counts, extension attributes included;
 *   - a statement-level macro call there: it can hold any of these;
 *   - moved earlier, `limits` and `charge` of the parent, which TaskJuggler takes only before a
 *     parent's first child;
 *   - a definition of a macro the block calls (or that such a macro calls): the call would find
 *     another text, or none;
 * - `unfixable-reference`, at the use, when a use would be read before its declaration: moved later,
 *   an `allocate` or an opaque statement (a report's `taskroot`, a `booking`, `limits { resources }`)
 *   that names the block's ids, or a macro call when a macro body names them; moved earlier, a use in
 *   the block, or in a macro it calls, of something declared in between (a flag, a shift, an account, a
 *   project id, a person or a task in an opaque statement or a macro). `depends`, `responsible` and `managers` are resolved after the whole
 *   plan is read, so they never count (checked with native TaskJuggler). Supplements and prefixes
 *   that would come too early are caught by verifyTree (task-verify.ts).
 *
 * Positions are placed through a file's first visit: a file read several times is refused before
 * this check.
 */
import type { SyntaxNode } from '@lezer/common';
import { compareParseOrder, type ParsePosition } from '../../workspace/include-order';
import { visitsOf } from '../../workspace/includes';
import type { PropertyKind, ResourceSymbol, TaskSymbol } from '../index';
import { statementKeyword, statementsIn } from '../tree';
import { fileText } from './lines';
import { insideAny } from './resource-checks';
import { refused, type EditContext, type Refused, type SourceRange } from './types';

export type { PropertyKind };

/** File-level statements that change what the resources (or root tasks) read after them get. */
const GLOBAL: Readonly<Record<PropertyKind, ReadonlySet<string>>> = {
	resource: new Set(['leaves', 'vacation', 'limits', 'rate']),
	task: new Set(['projectid']),
};

/**
 * Attributes that stay with the task or resource they are written in (Project.rb: not
 * `inheritedFromParent`, and TjpSyntaxRules.rb sets nothing else with them).
 */
const OWN: Readonly<Record<PropertyKind, ReadonlySet<string>>> = {
	task: new Set([
		'booking',
		'charge',
		'complete',
		'duration',
		'effort',
		'effortdone',
		'effortleft',
		'endcredit',
		'fail',
		'journalentry',
		'length',
		'limits',
		'maxstart',
		'milestone',
		'minend',
		'note',
		'startcredit',
		'warn',
	]),
	resource: new Set(['booking', 'email', 'fail', 'journalentry', 'warn']),
};

/** Of those, the ones TaskJuggler refuses once the parent has a child (`checkContainer`). */
const FIRST: ReadonlySet<string> = new Set(['charge', 'limits']);

interface Statement {
	readonly at: SourceRange;
	readonly keyword: string | null;
	readonly node: SyntaxNode;
	readonly text: string;
}

/** The file-level statements read strictly between two positions, of every included file. */
function readBetween(ctx: EditContext, from: ParsePosition, to: ParsePosition): Statement[] {
	const graph = ctx.ws.includes;
	const out: Statement[] = [];
	for (const path of graph.order) {
		const file = ctx.ws.files.get(path);
		if (!file || graph.tops.get(path) !== 'global') continue;
		const text = fileText(file);
		for (const node of statementsIn(file.tree.topNode)) {
			const at: SourceRange = { file: path, from: node.from, to: node.to };
			if (compareParseOrder(graph, from, at, 'first') >= 0) continue;
			if (compareParseOrder(graph, at, to, 'first') >= 0) continue;
			const src = text.slice(node.from, node.to);
			out.push({ at, node, text: src, keyword: statementKeyword(node, text) });
		}
	}
	return out;
}

/** The dotted words of a text: `a.b` is one word. */
const wordsOf = (text: string): ReadonlySet<string> => new Set(text.split(/[^\w.]+/));

const HAS_CALL = /\$\{/;

/** The macros a text calls, and the ones their bodies call, whichever definition is in force. */
function macrosOf(ctx: EditContext, text: string): ReadonlySet<string> {
	const { macros } = ctx.index;
	const out = new Set<string>();
	const todo = [text];
	for (let t = todo.pop(); t !== undefined; t = todo.pop()) {
		for (const m of t.matchAll(/\$\{\??\s*([A-Za-z_]\w*)/g)) {
			const name = m[1] ?? '';
			const defs = macros.get(name);
			if (!defs || out.has(name)) continue;
			out.add(name);
			todo.push(...defs.map((d) => d.text));
		}
	}
	return out;
}

/**
 * Opaque mentions of a task by the id a `taskprefix` shortens (`taskroot b` for `a.b`), which
 * `mentions` does not look for. Any tail of the id counts in a file read under a prefix.
 */
function prefixedMentions(ctx: EditContext, id: string): SourceRange[] {
	const tails = id.split('.').map((_, i, parts) => parts.slice(i).join('.'));
	const words = new RegExp(`(?<![\\w.!]|^author\\s+)(?:${tails.join('|')})(?![\\w])`);
	const out: SourceRange[] = [];
	for (const path of ctx.ws.includes.order) {
		const under = visitsOf(ctx.ws.includes, path).some(
			(v) => v.taskPrefix !== null || v.taskPrefixUnknown || v.property?.kind === 'task',
		);
		const file = under ? ctx.ws.files.get(path) : undefined;
		if (!file) continue;
		const text = fileText(file);
		for (const t of ctx.index.naming(path)) {
			if (t.reason === 'opaque' && words.test(text.slice(t.at.from, t.at.to))) out.push(t.at);
		}
	}
	return out;
}

/** Where a use of the block's own ids would be read before the block (module comment). */
function usesLeftBehind(
	ctx: EditContext,
	kind: PropertyKind,
	ids: readonly string[],
	block: SourceRange,
	pos: ParsePosition,
	between: readonly Statement[],
): SourceRange[] {
	const { index } = ctx;
	const early = (r: SourceRange): boolean =>
		compareParseOrder(ctx.ws.includes, r, pos, 'first') < 0;
	const at: SourceRange[] = [];
	const set = new Set(ids);
	if (kind === 'resource') {
		for (const a of index.allocations) {
			if (a.resource !== null && set.has(a.resource) && early(a.item)) at.push(a.item);
		}
	}
	const calls = between.filter((s) => s.node.name !== 'MacroStatement' && HAS_CALL.test(s.text));
	for (const id of ids) {
		for (const m of index.mentions(kind, id)) {
			if (m.reason === 'opaque' ? early(m.at) : calls.length > 0) at.push(m.at);
		}
		if (kind === 'task') at.push(...prefixedMentions(ctx, id).filter(early));
	}
	return at.filter((r) => !insideAny(r, [block]));
}

/** Uses in the block of something that would be declared only after it (module comment). */
function usesTooEarly(
	ctx: EditContext,
	block: SourceRange,
	pos: ParsePosition,
	old: ParsePosition,
	between: readonly Statement[],
): SourceRange[] {
	const { index } = ctx;
	const file = ctx.ws.files.get(block.file);
	if (!file) return [];
	const inBetween = (r: SourceRange): boolean =>
		compareParseOrder(ctx.ws.includes, pos, r, 'first') < 0 &&
		compareParseOrder(ctx.ws.includes, r, old, 'first') < 0;
	const text = fileText(file);
	const at: SourceRange[] = [];
	for (const r of index.references) {
		if (r.kind !== 'flag' || !insideAny(r.at, [block])) continue;
		const decl = index.flags.get(r.target ?? r.written);
		if (decl && inBetween(decl)) at.push(r.at);
	}
	// Accounts, shifts and project ids are not indexed: every id a statement in between declares.
	const other = new Set<string>();
	const projects = new Set<string>();
	for (const s of between) {
		for (const m of s.text.matchAll(/\b(?:account|shift)\s+([A-Za-z_]\w*)/g)) other.add(m[1] ?? '');
		if (s.keyword === 'projectids' || s.keyword === 'projectid')
			for (const w of wordsOf(s.text)) projects.add(w);
	}
	const names = new Set([...other, ...projects]);
	for (const t of index.tasks.values()) if (inBetween(t.decl.block)) names.add(t.id);
	for (const r of index.resources.values()) if (inBetween(r.decl.block)) names.add(r.id);
	for (const [flag, decl] of index.flags) if (inBetween(decl)) names.add(flag);
	const uses = (part: string): boolean => [...wordsOf(part)].some((w) => names.has(w));
	for (const t of index.textOnly(block.file)) {
		if (t.reason !== 'opaque' || !insideAny(t.at, [block])) continue;
		const part = text.slice(t.at.from, t.at.to);
		// The words of a status note use nothing; its `author` and `flags` have ranges of their own.
		if (!/^(jour|sum|det)/.test(part) && uses(part)) at.push(t.at);
	}
	const src = text.slice(block.from, block.to);
	for (const m of src.matchAll(/\bprojectid\s+([A-Za-z_]\w*)/g)) {
		const from = block.from + m.index;
		if (projects.has(m[1] ?? '')) at.push({ file: block.file, from, to: from + m[0].length });
	}
	// A macro's text is read where it is called: what it names must be declared there too.
	for (const name of macrosOf(ctx, src)) {
		for (const d of index.macros.get(name) ?? []) if (uses(d.text)) at.push(d.body);
	}
	return at;
}

/** The refusal of the module comment for moving `sym` (its subtree `ids`) to `pos`, or null. */
export function checkReadingOrder(
	ctx: EditContext,
	kind: PropertyKind,
	sym: TaskSymbol | ResourceSymbol,
	ids: readonly string[],
	pos: ParsePosition,
): Refused | null {
	const block = sym.decl.block;
	const old: ParsePosition = { file: block.file, from: block.from };
	const graph = ctx.ws.includes;
	const c = compareParseOrder(graph, pos, old, 'first');
	if (c === 0) return null;
	const [from, to] = c > 0 ? [old, pos] : [pos, old];
	const between = readBetween(ctx, from, to);
	const settings: SourceRange[] = between
		.filter((s) => s.node.name === 'MacroCallStatement')
		.map((s) => s.at);
	const file = ctx.ws.files.get(block.file);
	for (const name of macrosOf(ctx, file ? fileText(file).slice(block.from, block.to) : '')) {
		for (const d of ctx.index.macros.get(name) ?? []) {
			if (between.some((s) => insideAny(d.statement, [s.at]))) settings.push(d.statement);
		}
	}
	const parent =
		sym.parent === null
			? null
			: ((kind === 'task' ? ctx.index.tasks : ctx.index.resources).get(sym.parent) ?? null);
	if (parent) {
		const inBetween = (r: SourceRange): boolean =>
			compareParseOrder(graph, from, r, 'first') < 0 &&
			compareParseOrder(graph, r, to, 'first') < 0;
		for (const a of parent.attrs)
			if ((!OWN[kind].has(a.keyword) || (c < 0 && FIRST.has(a.keyword))) && inBetween(a.statement))
				settings.push(a.statement);
		settings.push(...parent.bodyMacroCalls.filter(inBetween));
	} else {
		for (const s of between)
			if (s.keyword !== null && GLOBAL[kind].has(s.keyword)) settings.push(s.at);
	}
	if (settings.length > 0) return refused('reading-order', settings);
	return checkUses(ctx, kind, sym, ids, pos, between);
}

/** `unfixable-reference` alone (module comment), which `moveTask` asks too. */
export function checkUses(
	ctx: EditContext,
	kind: PropertyKind,
	sym: TaskSymbol | ResourceSymbol,
	ids: readonly string[],
	pos: ParsePosition,
	known?: readonly Statement[],
): Refused | null {
	const { block } = sym.decl;
	const old: ParsePosition = { file: block.file, from: block.from };
	const later = compareParseOrder(ctx.ws.includes, pos, old, 'first') > 0;
	const between = known ?? (later ? readBetween(ctx, old, pos) : readBetween(ctx, pos, old));
	const uses = later
		? usesLeftBehind(ctx, kind, ids, block, pos, between)
		: usesTooEarly(ctx, block, pos, old, between);
	return uses.length > 0 ? refused('unfixable-reference', uses) : null;
}
