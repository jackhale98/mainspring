// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Every place the plan's text names a scenario, for `deleteScenario` (scenarios-manage.ts). TaskJuggler
 * refuses a plan that names one it has not (`unknown_scenario_id`, `operand_unkn_scen`), and a query in a
 * report's text only fails when the report is made. So all files the plan reads are walked token by token, not
 * only what the index has: accounts, shifts and reports are in no symbol. Checked with native tj3 3.8.4.
 *
 * - `own`: the statements with its prefix, wherever a prefix may stand (tasks, people, accounts, shifts,
 *   supplements; custom attributes too), and its declaration. They can go whole.
 * - `lists`: `scenarios plan, late` in a report or an export, which can do without it when another is left.
 * - `other`: what would have to be written anew: `scenarios late` alone, `scenario late` in an iCal
 *   report, `late.end` and `isactive(late)` in an expression, `sorttasks late.start.up`, a query with
 *   `scenario="late"`, `purge late:effort`, and a prefix with a comment behind it that the tree has in the
 *   statement before.
 * - `tracking`: `trackingscenario late`.
 * - `macros`: a macro with the name in its text (not in a comment, or in a string that names no scenario),
 *   a call that hands it over, and a macro call behind the prefix.
 *
 * A flag, task or person of the same name is none of these: `hidetask late` asks for a flag, `taskroot
 * late.design` for a task. A file the plan does not include is not read, by TaskJuggler neither.
 */
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import type { TjpFile } from '../document';
import { MACRO_TOKENS } from '../grammar/parser';
import type { SourceRange } from '../index';
import { enclosingStatement, isStatement, statementKeyword, syntaxIssues } from '../tree';
import { removeListItems } from './layout';
import { fileText, lineEnd, lineStart } from './lines';
import type { EditContext, EditOp } from './types';

export interface ScenarioUses {
	readonly own: ReadonlyArray<{ readonly file: TjpFile; readonly stmt: SyntaxNode }>;
	readonly lists: readonly EditOp[];
	readonly other: readonly SourceRange[];
	readonly tracking: readonly SourceRange[];
	readonly macros: readonly SourceRange[];
	/** Lines with a syntax error that have the name: what they mean is not known. */
	readonly broken: readonly SourceRange[];
}

/** The statements whose `a.b` is the id of a task, a person, an account or a report. */
const NAMES_ID: ReadonlySet<string> = new Set([
	...['task', 'newtask', 'taskroot', 'taskprefix', 'booking', 'supplement'],
	...['resource', 'resourceroot', 'resourceprefix', 'alternative', 'timesheet', 'statussheet'],
	...['account', 'accountroot', 'accountprefix', 'balance', 'charge', 'chargeset'],
	...['report', 'reportprefix', 'author'],
]);
/** The functions of an expression whose first argument is a task or a person. */
const OF_ID: ReadonlySet<string> = new Set([
	...['ischildof', 'isdependencyof', 'isdutyof', 'isfeatureof', 'isresponsibilityof'],
]);

/** The strings and comments of a macro's text. */
const APART = /"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|\/\*[^]*?\*\/|(?:#|\/\/)[^\n\r]*/g;
/** The macro's text without what cannot name a scenario; a cut-here string may hold any quote. */
const spoken = (body: string): string =>
	body.includes('-8<-')
		? body
		: body.replace(APART, (s) => (/^["']/.test(s) && /scenario|\$/.test(s) ? s : ' '));

export function scenarioUses(ctx: EditContext, id: string): ScenarioUses {
	const word = new RegExp(`(?<!\\w)${id}(?!\\w)`);
	const query = new RegExp(`\\bscenario\\s*=[\\s\\\\"']*${id}(?!\\w)`);
	const own: Array<{ file: TjpFile; stmt: SyntaxNode }> = [];
	const lists: EditOp[] = [];
	const [other, tracking, macros, broken] = [[], [], [], []] as SourceRange[][] as [
		SourceRange[],
		SourceRange[],
		SourceRange[],
		SourceRange[],
	];
	const declared = ctx.index.scenarios.find((s) => s.id === id)?.statement;
	const unclosed = [...ctx.index.macros.values()]
		.flat()
		.filter((d) => d.structural === 'unterminated');

	const walk = (file: TjpFile): void => {
		const text = fileText(file);
		if (!word.test(text)) return;
		const at = (n: { from: number; to: number }): SourceRange => ({
			file: file.path,
			from: n.from,
			to: n.to,
		});
		const said = (n: { from: number; to: number }): string => text.slice(n.from, n.to);
		/** The statement a token is in, for the place of a refusal. */
		const around = (n: SyntaxNode): SourceRange => at(enclosingStatement(n) ?? n);

		const macro = (stmt: SyntaxNode): void => {
			const body = stmt.getChild('MacroBody');
			if (!body) return;
			const odd = unclosed.some(
				(d) => d.body.file === file.path && d.body.from === body.from && d.body.to === body.to,
			);
			if (word.test(odd ? said(body) : spoken(said(body)))) macros.push(at(body));
		};
		/** `scenarios plan, late`: without it, or a use when none is left. */
		const list = (n: SyntaxNode): void => {
			const items: SyntaxNode[] = [];
			for (let c = n.parent?.firstChild?.nextSibling; c; c = c.nextSibling)
				if (c.name === 'Identifier' || MACRO_TOKENS.has(c.name)) items.push(c);
			// Named twice, it goes in one step, at the first.
			const at = items.flatMap((x, i) => (said(x) === id ? [i] : []));
			if (items[at[0] ?? 0]?.from !== n.from) return;
			const ops = removeListItems(file, items, at);
			if (ops) lists.push(...ops);
			else other.push(around(n));
		};
		/** Whether a name in brackets is the scenario of a function, as in `isdutyof(ana, late)`. */
		const argument = (n: SyntaxNode): boolean => {
			const fn = n.parent?.name === 'Group' ? n.parent.prevSibling : null;
			if (fn?.name !== 'Identifier') return false;
			let first = true;
			for (let c = n.prevSibling; c; c = c.prevSibling) if (c.name === 'Comma') first = false;
			return !(first && OF_ID.has(said(fn).replace(/_$/, '')));
		};
		const token = (ref: SyntaxNodeRef): void => {
			const n = ref.node;
			if (MACRO_TOKENS.has(n.name) && n.name !== 'TemplateString') {
				if (word.test(said(n))) macros.push(at(n));
			} else if (n.name === 'String' || n.name === 'TemplateString') {
				if (query.test(said(n))) other.push(at(n));
			} else if (n.name === 'ScenarioPrefix') {
				// Behind `purge`: a prefix that leads a statement is not come to.
				if (said(n) === `${id}:`) other.push(around(n));
			} else if (n.name === 'Identifier' && said(n) === id) {
				const stmt = n.parent && isStatement(n.parent) ? n.parent : null;
				const keyword = stmt && statementKeyword(stmt, text);
				if (keyword === 'scenarios') list(n);
				else if (keyword === 'trackingscenario') tracking.push(around(n));
				else if (keyword === 'scenario' || argument(n)) other.push(around(n));
			} else if (n.name === 'AbsoluteId' && said(n).startsWith(`${id}.`)) {
				const group = n.parent?.name === 'Group';
				if (!group && n.parent?.name !== 'OpaqueStatement') return;
				const stmt = enclosingStatement(n);
				if (NAMES_ID.has((stmt && statementKeyword(stmt, text)) ?? '')) return;
				if (group && n.parent?.prevSibling?.name === 'Identifier' && !argument(n)) return;
				other.push(around(n));
			}
		};
		file.tree.iterate({
			enter: (ref) => {
				if (ref.name === 'MacroStatement') {
					macro(ref.node);
					return false;
				}
				if (isStatement(ref)) {
					const first = ref.node.firstChild;
					const mine =
						(first?.name === 'ScenarioPrefix' && said(first) === `${id}:`) ||
						(declared?.file === file.path && declared.from === ref.from && declared.to === ref.to);
					if (mine) {
						own.push({ file, stmt: ref.node });
						// `late:Foo "x"` above `late: # why`: the tree has the second prefix as a word of
						// the first statement, and what it leads as a plain one.
						for (const p of ref.node.getChildren('ScenarioPrefix'))
							if (p.from > ref.from) other.push(at(p));
					}
					return !mine;
				}
				token(ref);
				return undefined;
			},
		});
		for (const e of syntaxIssues(file.tree, file.text))
			if (word.test(text.slice(lineStart(text, e.from), lineEnd(text, e.to)))) broken.push(at(e));
	};
	for (const path of new Set(ctx.index.visits.map((v) => v.file))) {
		const file = ctx.ws.files.get(path);
		if (file) walk(file);
	}
	return { own, lists, other, tracking, macros, broken };
}
