// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `addInclude` (phase-4.md 21, "New file"): writes `include "<name>"` in the entry `.tjp` for a
 * workspace `.tji` file. TaskJuggler reads in order, and a task's `allocate` needs its resource
 * declared first, so the place depends on what the file is for (`IncludeKind`):
 *
 * - 'people' ("People and settings"): after the project header and the run of top-level `include`
 *   statements that directly follows it (comments between them are fine), so before the first
 *   other statement. The run stops before an include whose files (that file and those it
 *   includes) declare or supplement a task, or may (a top-level macro call there, a name written
 *   as a macro): the people must come before every task that could allocate them. With no such
 *   includes, the line goes right after the header.
 * - 'tasks': at the end of the file, after its last statement (and that statement's trailing
 *   comment). Comment lines after the last statement stay below the new line. The bookings file of a
 *   frozen plan stays last (freeze.ts), so that work on the new file's tasks can be frozen, and a frozen
 *   task can move there.
 *
 * The name is relative to the entry's directory (paths.ts `includeName`: `parts/build.tji`,
 * `../shared/people.tji`), written as a double-quoted string, and must resolve back to the file as
 * TaskJuggler resolves it.
 *
 * Layout: the line goes on its own line below the anchor statement (the header, the last include
 * of the run, or the last statement), at the anchor's indentation, with the line break of the
 * anchor's line (CRLF files stay CRLF; a file without a final line break keeps none). When the
 * anchor is not an `include` and spans several lines (a header with a body, a task block), a blank
 * line separates the new line from it; otherwise none. When other text follows the anchor on its
 * line, the statement goes after it on that line.
 *
 * A file about to be added (review M1): with `adding`, `file` need not be in the workspace yet; it
 * is planned as if it were there, resolved against the workspace's paths plus its own, so the
 * caller can ask first (`canInclude`, include-check.ts) and create the file only when the include
 * will be written. The edit changes only the entry, so it applies after `Workspace.addFile` as
 * well (addFile never changes the entry's version). Without `adding`, a path that is not a
 * workspace file is `unknown-target`: a dispatched intent never names a file that is not there.
 *
 * Answers:
 * - noop `already-set` when an include anywhere in the graph already resolves to the file, by any
 *   spelling (`./a.tji`, `x/../a.tji`), or names it from a prolog; for a file about to be added,
 *   also an include that does not find it yet but will;
 * - `unknown-target` when `file` is not a workspace file (and not `adding`); `invalid-value` when
 *   it is not a `.tji` file (TaskJuggler's bad_include_suffix); `unsafe-text` when its name holds
 *   `${`, `$(` or a line break; `unsupported-form` when the entry has no `project` header of its
 *   own;
 * - `text-only` when the graph may miss an include (includes.ts `hiddenIncludes`: an include whose
 *   name is a macro call, or a macro body that mentions `include`): the file may be read already,
 *   and including it again would declare its contents twice (review L1);
 * - `text-only` when the place touches a macro: the anchor is a statement-level macro call that is
 *   not a safe keyword-led one (the index never counts a file-level call as safe, so in practice
 *   any), the next significant text is a macro call or expanded text, or the place is inside a
 *   text-only range (refuse.ts, refuse-macro.ts); `syntax-error` when the anchor holds an error
 *   node, or, for 'tasks', an error node follows it.
 *
 * The intent names no task or resource, so the dispatcher's checks of ADR-0018 have nothing to
 * map: it is planned on the fresh index. It can change ids (the included file's declarations are
 * read), which edits-plan.ts `ID_CHANGES` records.
 */
import type { SyntaxNode } from '@lezer/common';
import { hiddenIncludes, type IncludeEdge } from '../../workspace/includes';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import {
	includeName,
	isWorkspacePath,
	pathLookup,
	resolveIncludePath,
} from '../../workspace/paths';
import type { TjpFile } from '../document';
import { statementsIn, syntaxIssues } from '../tree';
import { printString } from '../values';
import type { IntentHandler } from './apply';
import {
	breakLength,
	fileText,
	isBreak,
	lineBreakNear,
	lineEnd,
	lineIndent,
	startsLine,
	trailingEnd,
} from './lines';
import { checkSafeText, errorInside } from './refuse';
import { keywordLedSafeCall } from './refuse-macro';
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
	type WorkspacePath,
} from './types';

const range = (file: string, n: { from: number; to: number }): SourceRange => ({
	file,
	from: n.from,
	to: n.to,
});

/** Whether the files an include reads (it and those it includes) may declare a task. */
function mayDeclareTasks(ctx: EditContext, edge: IncludeEdge): boolean {
	if (edge.problem === 'macro-path' || edge.problem === 'no-name') return true;
	if (edge.visit === null) return false;
	const { visits } = ctx.ws.includes;
	const under = new Set<number>([edge.visit]);
	const files = new Set<string>();
	for (const v of visits) {
		if (v.index === edge.visit || (v.parent !== null && under.has(v.parent))) {
			under.add(v.index);
			files.add(v.file);
		}
	}
	for (const t of ctx.index.tasks.values()) {
		if ([t.decl, ...t.supplements].some((d) => files.has(d.block.file))) return true;
	}
	if (ctx.index.unresolved.some((u) => u.kind === 'task' && files.has(u.decl.block.file))) {
		return true;
	}
	for (const path of files) {
		const f = ctx.ws.files.get(path);
		if (f && statementsIn(f.tree.topNode).some((s) => s.name === 'MacroCallStatement')) return true;
	}
	return false;
}

/** The statement the new line goes after (module comment). */
function anchorOf(
	ctx: EditContext,
	intent: IntentOf<'addInclude'>,
	stmts: readonly SyntaxNode[],
	header: number,
): SyntaxNode {
	const entry = ctx.ws.entry;
	if (intent.kind === 'tasks') {
		const last = stmts[stmts.length - 1] as SyntaxNode;
		const text = ctx.ws.files.get(entry)?.text.sliceString(last.from, last.to) ?? '';
		return (/^include.*-bookings\.tji"/.test(text) && stmts[stmts.length - 2]) || last;
	}
	let anchor = stmts[header] as SyntaxNode;
	for (const s of stmts.slice(header + 1)) {
		if (s.name !== 'IncludeStatement') break;
		const edge = ctx.ws.includes.edges.find(
			(e) => e.parentVisit === 0 && e.from === entry && e.site.from === s.from,
		);
		if (!edge || mayDeclareTasks(ctx, edge)) break;
		anchor = s;
	}
	return anchor;
}

/**
 * `text-only` when the graph may miss an include (module comment): a file it calls not included may
 * be read already.
 */
export function checkHiddenIncludes(ws: WorkspaceSnapshot): Refused | null {
	const hidden = hiddenIncludes(ws).filter((h) => h.reason !== 'no-name');
	if (hidden.length === 0) return null;
	return refused(
		'text-only',
		hidden.map((h) => h.at),
		{ textOnly: hidden[0]?.reason === 'macro-body' ? 'macro-body' : 'macro-call' },
	);
}

/** `include "<name>"` as `from` writes it for `file`, or `unsafe-text` (module comment). */
export function includeStatement(
	ws: WorkspaceSnapshot,
	from: WorkspacePath,
	file: WorkspacePath,
): string | Refused {
	const name = includeName(from, file);
	const back = resolveIncludePath(from, name, pathLookup([...ws.files.keys(), file]));
	if (!back.ok || back.path !== file) throw new Error(`include name ${name} does not resolve`);
	const unsafe = checkSafeText(name);
	if (unsafe) return unsafe;
	const quoted = printString(name, { style: 'double' });
	return quoted.ok ? `include ${quoted.value}` : refused('unsafe-text');
}

export function planAddInclude(ctx: EditContext, intent: IntentOf<'addInclude'>): IntentPlan {
	const entry = ctx.ws.entry;
	const file = ctx.ws.files.get(entry);
	const exists = ctx.ws.files.has(intent.file);
	if (!file || (!exists && !intent.adding) || !isWorkspacePath(intent.file)) {
		return refused('unknown-target');
	}
	if (!intent.file.endsWith('.tji')) return refused('invalid-value');
	const lookup = pathLookup(exists ? ctx.ws.files.keys() : [...ctx.ws.files.keys(), intent.file]);
	// An include that names the file already: one that reaches it, or, for a file about to be
	// added, one that does not find it yet.
	const names = (e: IncludeEdge): boolean => {
		if (e.target === intent.file) return true;
		if (exists || e.problem !== 'not-found') return false;
		const r = resolveIncludePath(e.from, e.literal, lookup);
		return r.ok && r.path === intent.file;
	};
	if (ctx.ws.includes.edges.some(names)) return noop('already-set');
	return checkHiddenIncludes(ctx.ws) ?? placeInclude(ctx, file, intent);
}

/** The line of a new include, for one that is known to be wanted (`addInclude`, a freeze). */
export function placeInclude(
	ctx: EditContext,
	file: TjpFile,
	intent: IntentOf<'addInclude'>,
): EditOp[] | Refused {
	const entry = ctx.ws.entry;
	const stmt = includeStatement(ctx.ws, entry, intent.file);
	if (isRefused(stmt)) return stmt;

	const stmts = statementsIn(file.tree.topNode);
	const header = stmts.findIndex((s) => s.name === 'ProjectStatement');
	if (header < 0) return refused('unsupported-form');
	const anchor = anchorOf(ctx, intent, stmts, header);
	const at = [range(entry, anchor)];
	const err = errorInside(file, anchor);
	if (err) return refused('syntax-error', [range(entry, err)]);
	if (intent.kind === 'tasks') {
		const after = syntaxIssues(file.tree, file.text).find((i) => i.from >= anchor.to);
		if (after) return refused('syntax-error', [range(entry, after)]);
	}
	if (anchor.name === 'MacroCallStatement') {
		const call = anchor.firstChild;
		if (!call || !keywordLedSafeCall(ctx, file, call)) {
			return refused('text-only', at, { textOnly: 'macro-call' });
		}
	}

	const text = fileText(file);
	const select = { from: 'include '.length + 1, to: stmt.length - 1 };
	const point = (pos: number, before: string, after: string): EditOp[] => [
		{
			file: entry,
			from: pos,
			to: pos,
			insert: before + stmt + after,
			element: { from: pos, to: pos },
			select: { from: before.length + select.from, to: before.length + select.to },
		},
	];
	const end = trailingEnd(file, anchor.to);
	if (end === null) return point(anchor.to, ' ', '');
	const indent = startsLine(text, anchor.from) ? lineIndent(text, anchor.from) : '';
	const eol = lineBreakNear(text, anchor.to);
	const spans = text.slice(anchor.from, anchor.to).split('').some(isBreak);
	const blank = anchor.name !== 'IncludeStatement' && spans ? eol : '';
	const le = lineEnd(text, end);
	const n = breakLength(text, le);
	if (n > 0) return point(le + n, blank + indent, eol);
	return point(le, eol + blank + indent, '');
}

export const INCLUDE_HANDLERS: {
	readonly addInclude: IntentHandler<'addInclude'>;
} = {
	addInclude: { plan: planAddInclude },
};
