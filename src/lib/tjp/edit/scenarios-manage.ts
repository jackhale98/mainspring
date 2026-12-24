// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `renameScenario` and `deleteScenario` (ADR-0026 #6).
 *
 * `renameScenario` rewrites the name in the declaration, in its quotes. A plan without a `scenario`
 * statement has no name to rewrite: `unknown-target`. It shows no scenario, and `addScenario` takes a name
 * for the plan's own one (`top`).
 *
 * `deleteScenario` removes the declaration and every statement with the scenario's prefix, in every file the
 * plan reads (scenario-uses.ts), and takes it out of the lists of scenarios of a report. So what
 * `addScenario` and edits in the new scenario wrote is undone byte for byte. An edit in `task a "A"`
 * writes a body, and one in `task a "A" { }` reads the same after it, so a body that has nothing else
 * goes with its braces where the file writes its other empty declarations without (as TaskJuggler takes
 * both for the same, the wrong guess costs a pair of braces). Comments stay, as for every statement that
 * is removed (remove.ts); those within a removed statement go with it.
 *
 * The top declaration stays, also when `addScenario` wrote it: `scenario plan "Plan"`. The text does not
 * say who did, and TaskJuggler's own top scenario is called "Plan Scenario", which reports show.
 *
 * Refused, each cause with a reason of its own, so that a view can say it in its words:
 *
 * - `unsupported-form`: the top scenario. TaskJuggler needs one.
 * - `inherited`: it has scenarios below it, which take their values from it. They are to go first, one by
 *   one: that is a decision about each.
 * - `conflicting-attribute`: the `trackingscenario` names it.
 * - `inherits-bookings`: the scenario above it lies below the tracking scenario and would be a last
 *   one without it. Then TaskJuggler gives it the tracking scenario's recorded work, which moves its dates,
 *   and refuses its own (`no_own_task_booking`). `addScenario` refuses the way there for the same reason.
 * - `reading-order`: a value of it is read before a plain one, or one of a scenario above. TaskJuggler
 *   stops at such an overwrite, without the direction or the size the later statement gives, so without
 *   the first value the other scenarios would get other dates. `macro-in-body` where a macro called after
 *   such a value may hold the later statement.
 * - `unfixable-reference`: a report names it where no other name could stand in for it.
 * - `text-only`, `macro-in-body`: a macro writes its name or may declare a scenario, or an include whose
 *   file is not known. `syntax-error`: a line with an error has its name.
 * - `shared-declaration`: a statement of it is in a file read more than once. Going is the same in each
 *   reading, so it passes once confirmed, as an edit of the value does.
 *
 * Loads with the view that needs it: importing this module registers the handlers.
 */
import type { SyntaxNode } from '@lezer/common';
import type { TjpFile } from '../document';
import type { ScenarioSymbol, SourceRange, TaskSymbol } from '../index';
import { bodyOf, isStatement, statementKeyword, statementsIn } from '../tree';
import { addHandlers } from './apply';
import { takesWork, unreadTracking } from './bookings-checks';
import { replaceString } from './custom-attr';
import { topScenario } from './dep-graph';
import {
	fileText,
	isBlankChar,
	lineEnd,
	removeStatements,
	statementNode,
	trailingEnd,
} from './layout';
import { projectOf } from './project';
import { fileOf } from './props';
import { checkOps, checkSafeText } from './refuse';
import { READ, readTask, SLOTS, type Values } from './scenario-reads';
import { macroInBody } from './task-attrs-checks';
import { readBefore } from './task-attrs-value';
import { scenarioUses, type ScenarioUses } from './scenario-uses';
import { hasBookings, hidden } from './scenarios';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
} from './types';
import { lateEditNames } from '../../strings-edit-names';

const macro = (at: readonly SourceRange[]): Refused =>
	refused('text-only', at, { textOnly: 'macro-call' });

/** The scenario as the text declares it, once; a macro may declare the one the text has not. */
function declared(ctx: EditContext, id: string): ScenarioSymbol | Refused {
	const p = projectOf(ctx);
	if (isRefused(p)) return p;
	const [one, ...more] = ctx.index.scenarios.filter((s) => s.id === id);
	if (more.length > 0)
		return refused(
			'id-collision',
			more.map((s) => s.statement),
		);
	return one ?? hidden(ctx, p.decl.block) ?? refused('unknown-target', [p.decl.header]);
}

function planRename(ctx: EditContext, intent: IntentOf<'renameScenario'>): IntentPlan {
	const s = declared(ctx, intent.id);
	if (isRefused(s)) return s;
	const at = [s.statement];
	if (intent.name.trim() === '') return refused('invalid-value', at);
	const unsafe = checkSafeText(intent.name, at);
	if (unsafe) return unsafe;
	const file = fileOf(ctx, s.statement);
	if (isRefused(file)) return file;
	const name = statementNode(file, s.statement)?.getChild('String');
	if (!name) return macro(at);
	const op = replaceString(file, { from: name.from, to: name.to }, intent.name);
	if (op === null) return noop('already-set');
	return isRefused(op) ? op : [{ ...op, opaque: [whole(file)] }];
}

/** Every opaque statement of the file has been read (scenario-uses.ts), so none is in the way. */
const whole = (file: TjpFile): { from: number; to: number } => ({ from: 0, to: file.text.length });

/** What has a body only for what is in it. A supplement without one would say nothing. */
const bodyMayGo = (owner: SyntaxNode, text: string): boolean =>
	owner.name === 'TaskStatement' ||
	owner.name === 'ResourceStatement' ||
	statementKeyword(owner, text) === 'scenario';

/** Whether the file mostly writes a declaration with nothing in it as `task a "A" { }`. */
function keepsBraces(file: TjpFile): boolean {
	const text = fileText(file);
	let n = 0;
	file.tree.iterate({
		enter: ({ name, node }) => {
			if (name === 'MacroStatement') return false;
			if (!isStatement(node) || !bodyMayGo(node, text)) return undefined;
			const body = bodyOf(node);
			if (!body) n--;
			else if (text.slice(body.from + 1, body.to - 1).trim() === '') n++;
			return undefined;
		},
	});
	return n > 0;
}

/**
 * The ops that take a body away with its braces, as `insertStatement` writes one, a comment behind the
 * header kept there; null when it holds more than what is `gone`, or is written otherwise.
 */
function emptied(file: TjpFile, body: SyntaxNode, gone: ReadonlySet<number>): EditOp[] | null {
	const text = fileText(file);
	const owner = body.parent;
	const [open, close] = [body.firstChild, body.lastChild];
	if (!owner || !bodyMayGo(owner, text) || !open || close?.name !== 'CloseBrace') return null;
	if (statementsIn(body).some((s) => !gone.has(s.from))) return null;
	const comments = [...body.getChildren('LineComment'), ...body.getChildren('BlockComment')];
	const [comment, ...rest] = comments;
	let from = body.from;
	while (isBlankChar(text[from - 1])) from--;
	if (rest.length > 0 || from !== body.prevSibling?.to) return null;
	const cut = (a: number, b: number): EditOp => ({
		file: file.path,
		from: a,
		to: b,
		insert: '',
		element: { from: body.from, to: body.to },
		target: { from, to: body.to },
	});
	if (!comment) return [cut(from, body.to)];
	// What follows the brace on its line would be in the comment.
	const line = lineEnd(text, open.to);
	const behind = comment.to === line && text.slice(open.to, comment.from).trim() === '';
	if (!behind || trailingEnd(file, body.to) === null) return null;
	return [cut(from, open.to), cut(line, body.to)];
}

/** The ops that remove the scenario's statements of one file, with the bodies left empty. */
function removal(ctx: EditContext, file: TjpFile, stmts: readonly SyntaxNode[]): EditOp[] {
	const byBody = new Map<number, SyntaxNode[]>();
	for (const s of stmts) {
		const at = s.parent?.from ?? 0;
		byBody.set(at, [...(byBody.get(at) ?? []), s]);
	}
	const gone = new Set(stmts.map((s) => s.from));
	const opaque = [whole(file)];
	const braces = keepsBraces(file);
	const out: EditOp[] = [];
	const left: SyntaxNode[] = [];
	for (const list of byBody.values()) {
		const body = list[0]?.parent;
		const ops = body?.name === 'Body' && !braces ? emptied(file, body, gone) : null;
		const all = ops?.map((op) => ({ ...op, opaque }));
		// The braces keep the header apart from a macro call that follows.
		if (all && !checkOps(ctx, all, true)) out.push(...all);
		else left.push(...list);
	}
	const lines = removeStatements(
		file,
		left.map((s) => ({ stmt: { from: s.from, to: s.to } })),
	);
	return [...out, ...lines.map((op) => ({ ...op, opaque }))];
}

/** Whether the scenario above becomes one that takes its recorded work from the tracking one. */
function parentInherits(ctx: EditContext, s: ScenarioSymbol): Refused | null {
	if (!hasBookings(ctx)) return null;
	const unread = unreadTracking(ctx);
	if (unread) return macro([unread]);
	const { scenarios, project } = ctx.index;
	const up = scenarios.find((x) => x.id === s.parent);
	if (!up || up.parent === null || !takesWork(ctx, up.parent)) return null;
	if (scenarios.some((x) => x.parent === up.id && x.id !== s.id)) return null;
	const at = project?.attrs.filter((a) => a.keyword === 'trackingscenario').pop();
	return refused('inherits-bookings', [at?.statement ?? up.statement]);
}

/** What a scenario has of a task, and from which statements, as text to compare. */
const digest = ({ cells, ...rest }: Values): string =>
	JSON.stringify([
		rest,
		SLOTS.map((k) => [cells[k].by?.at.file, cells[k].by?.at.from, cells[k].provided]),
	]);

/** Whether a scenario other than `id` has something else of the task without its statements `gone`. */
function affects(ctx: EditContext, sym: TaskSymbol, id: string, gone: TaskSymbol['attrs']) {
	const without = { scenario: id, attr: '', value: null, at: null, replaces: gone };
	const after = readTask(ctx, sym, without);
	return [...readTask(ctx, sym)].some(([x, was]) => {
		const is = after.get(x);
		return x !== id && (!is || digest(was) !== digest(is));
	});
}

/** The values whose overwriting TaskJuggler stops at, leaving out what the later statement does besides. */
const STOPS: ReadonlySet<string> = new Set([
	'milestone',
	'duration',
	'length',
	'effort',
	'start',
	'end',
	'period',
]);

/** A macro called after one of the statements `own` that may hold a value they stopped. */
function stoppedMacro(ctx: EditContext, sym: TaskSymbol, own: TaskSymbol['attrs']): Refused | null {
	const stops = own.filter((a) => STOPS.has(a.keyword));
	const later = sym.bodyMacroCalls.filter((c) =>
		stops.some((a) => readBefore(ctx, a.statement, c)),
	);
	return later.length > 0 ? macroInBody(ctx, { ...sym, bodyMacroCalls: later }, STOPS) : null;
}

/** Tasks where another scenario would read something else without the statements that go. */
function readOtherwise(ctx: EditContext, id: string, uses: ScenarioUses): Refused | null {
	const gone = new Set(uses.own.map(({ file, stmt }) => `${file.path}:${stmt.from}`));
	const at: SourceRange[] = [];
	for (const sym of ctx.index.tasks.values()) {
		const own = sym.attrs.filter(
			(a) => READ.has(a.keyword) && gone.has(`${a.statement.file}:${a.statement.from}`),
		);
		if (own.length === 0) continue;
		const macros = stoppedMacro(ctx, sym, own);
		if (macros) return macros;
		if (affects(ctx, sym, id, own)) at.push(...own.map((a) => a.statement));
	}
	return at.length > 0 ? refused('reading-order', at) : null;
}

function planDelete(ctx: EditContext, { id }: IntentOf<'deleteScenario'>): IntentPlan {
	const { index, ws } = ctx;
	if (id === topScenario(index)) {
		const at = index.scenarios[0]?.statement ?? index.project?.decl.header;
		return refused('unsupported-form', at ? [at] : []);
	}
	const s = declared(ctx, id);
	if (isRefused(s)) return s;
	if (s.parent === null) return refused('unsupported-form', [s.statement]);
	const below = index.scenarios.filter((x) => x.parent === id);
	if (below.length > 0)
		return refused(
			'inherited',
			below.map((x) => x.statement),
		);
	const uses = scenarioUses(ctx, id);
	if (uses.tracking.length > 0) return refused('conflicting-attribute', uses.tracking);
	const block = index.project?.decl.block;
	const macros = block ? hidden(ctx, block) : null;
	if (macros) return macros;
	const unread = ws.includes.edges.filter(
		(e) => e.problem === 'macro-path' || e.problem === 'no-name',
	);
	if (unread.length > 0) return macro(unread.map((e) => e.site));
	if (uses.macros.length > 0) return macro(uses.macros);
	if (uses.other.length > 0) return refused('unfixable-reference', uses.other);
	if (uses.broken.length > 0) return refused('syntax-error', uses.broken);
	const bad = parentInherits(ctx, s) ?? readOtherwise(ctx, id, uses);
	if (bad) return bad;
	const byFile = new Map<TjpFile, SyntaxNode[]>();
	for (const { file, stmt } of uses.own) byFile.set(file, [...(byFile.get(file) ?? []), stmt]);
	return [
		...[...byFile].flatMap(([file, stmts]) => removal(ctx, file, stmts)),
		...uses.lists.map((op) => {
			const file = ws.files.get(op.file);
			return file ? { ...op, opaque: [whole(file)] } : op;
		}),
	];
}

addHandlers(
	{
		renameScenario: { plan: planRename },
		deleteScenario: { plan: planDelete, sameInEveryVisit: true },
	},
	lateEditNames,
);
