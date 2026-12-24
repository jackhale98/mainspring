// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the text says about costs, as TaskJuggler reads it (ADR-0030). The index has `chargeset`, `charge` and
 * `purge` as opaque statements of a task and nothing about accounts, so this module reads the accounts, and
 * costs-facts.ts what holds for each task. Used by costs-read.ts (views), the cost intents, and what a move
 * does for costs (costs-move.ts).
 *
 * How TaskJuggler reads them (TjpSyntaxRules.rb, checked with native TaskJuggler):
 *
 * - An account's id is one word for the whole plan, also for an account in another one. `aggregate` is
 *   passed down. Tasks can be charged to an account without accounts in it only.
 * - A task starts with the chargesets its parent had when the task's header was read. Its own `chargeset`
 *   is added to them, and `purge chargeset` empties them. Two under one top-level account are an error.
 * - Neither `chargeset` nor `charge` may follow a subtask, and a `charge` needs a chargeset read before it.
 *   Each charge counts for every chargeset of the task.
 * - `balance A B` wants two top-level accounts, `balance -` takes it back, and the last one holds.
 */
import type { SyntaxNode } from '@lezer/common';
import { compareParseOrder } from '../../workspace/include-order';
import { visitsOf } from '../../workspace/includes';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SourceRange, SymbolIndex } from '../index';
import { bodyOf, statementKeyword, statementsIn } from '../tree';
import { parseString } from '../values';
import type { CostLock } from './costs-types';
import { fileText } from './lines';
import { mayWrite } from './costs-macros';

export interface Account {
	readonly id: string;
	readonly name: string;
	readonly parent: string | null;
	/** The top-level account it is in, or itself. */
	readonly top: string;
	readonly group: boolean;
	readonly people: boolean;
	/** The `account` statement. */
	readonly at: SourceRange;
	/** The file-level statement it is in: its own, another account's, or a `supplement account`. */
	readonly outer: SourceRange;
}

export interface GlobalLine {
	readonly at: SourceRange;
	/** The two ids of `balance`, null for `balance -`; the amount of `rate`. */
	readonly ids: readonly string[] | null;
	readonly value: SourceRange | null;
	readonly lock: CostLock | null;
}

/** The accounts and settings of a plan, in reading order. */
export interface PlanCosts {
	readonly accounts: readonly Account[];
	readonly byId: ReadonlyMap<string, Account>;
	readonly balances: readonly GlobalLine[];
	readonly rates: readonly GlobalLine[];
	/** Something the text does not show may write accounts or `balance`. */
	readonly hidden: CostLock | null;
	readonly hiddenRate: CostLock | null;
	/** The two accounts of `balance`; null: costs are off. */
	readonly on: { readonly cost: string; readonly revenue: string } | null;
}

export const before = (ws: WorkspaceSnapshot, a: SourceRange, b: SourceRange): boolean =>
	compareParseOrder(ws.includes, a, b, 'first') < 0;

const SKIP = /^(Keyword|ScenarioPrefix|Body|LineComment|BlockComment)$/;
export const MACRO = /^(Macro|Env|Template)/;

/** The words of a statement behind its keyword, without comments and body. */
export const words = (stmt: SyntaxNode): SyntaxNode[] => {
	const out: SyntaxNode[] = [];
	for (let c = stmt.firstChild; c; c = c.nextSibling) if (!SKIP.test(c.name)) out.push(c);
	return out;
};

export const isShared = (ws: WorkspaceSnapshot, file: string): boolean =>
	visitsOf(ws.includes, file).length > 1;

/** Whether an include gives the ids of its accounts a prefix. The include graph leaves that out. */
const prefixed = (ws: WorkspaceSnapshot): boolean =>
	ws.includes.edges.some((e) =>
		/\baccountprefix\b/.test(
			ws.files.get(e.site.file)?.text.sliceString(e.site.from, e.site.to) ?? '',
		),
	);

const plans = new WeakMap<SymbolIndex, PlanCosts>();

export function planCosts(ws: WorkspaceSnapshot, index: SymbolIndex): PlanCosts {
	let p = plans.get(index);
	if (!p) plans.set(index, (p = readPlan(ws, index)));
	return p;
}

interface Statement {
	readonly node: SyntaxNode;
	readonly keyword: string | null;
	readonly at: SourceRange;
	readonly text: string;
}

/** The file-level statements that can say something about costs, in reading order. */
function globals(ws: WorkspaceSnapshot): Statement[] {
	const out: Statement[] = [];
	for (const [path, top] of ws.includes.tops) {
		const file = ws.files.get(path);
		if (!file || top !== 'global') continue;
		const text = fileText(file);
		for (const node of statementsIn(file.tree.topNode)) {
			const keyword = statementKeyword(node, text);
			if (
				node.name === 'MacroCallStatement' ||
				/^(account|balance|rate|supplement)$/.test(keyword ?? '')
			)
				out.push({ node, keyword, text, at: { file: path, from: node.from, to: node.to } });
		}
	}
	return out.sort((a, b) => compareParseOrder(ws.includes, a.at, b.at, 'first'));
}

function readPlan(ws: WorkspaceSnapshot, index: SymbolIndex): PlanCosts {
	const accounts: Account[] = [];
	const byId = new Map<string, Account>();
	const groups = new Set<string>();
	const balances: GlobalLine[] = [];
	const rates: GlobalLine[] = [];
	const calls: SourceRange[] = [];
	let hidden: CostLock | null = prefixed(ws) ? 'prefix' : null;

	const body = (s: Statement, owner: Account | null, outer: SourceRange): boolean => {
		let people = owner?.people ?? false;
		const inner = bodyOf(s.node);
		for (const node of inner ? statementsIn(inner) : []) {
			const c: Statement = {
				...s,
				node,
				keyword: statementKeyword(node, s.text),
				at: { file: s.at.file, from: node.from, to: node.to },
			};
			if (c.keyword === 'aggregate') people = /resources/.test(s.text.slice(node.from, node.to));
			else if (c.keyword === 'account') {
				if (owner) groups.add(owner.id);
				account(c, owner && { ...owner, people }, outer);
			} else if (node.name === 'MacroCallStatement') calls.push(c.at);
		}
		return people;
	};
	const account = (s: Statement, parent: Account | null, outer: SourceRange): void => {
		const [idNode, nameNode] = words(s.node);
		if (idNode?.name !== 'Identifier' || nameNode?.name !== 'String') {
			// One without an id counts, but nothing can name it.
			return void (idNode?.name !== 'String' && (hidden ??= 'macro'));
		}
		const id = s.text.slice(idNode.from, idNode.to);
		const name = parseString(s.text.slice(nameNode.from, nameNode.to));
		const a: Account = {
			id,
			name: name.ok ? name.value : id,
			parent: parent?.id ?? null,
			top: parent?.top ?? id,
			group: false,
			people: parent?.people ?? false,
			at: s.at,
			outer,
		};
		if (isShared(ws, s.at.file)) hidden ??= 'shared';
		const i = accounts.push(a) - 1;
		byId.set(id, a);
		const people = body(s, a, outer);
		if (people !== a.people) accounts[i] = { ...a, people };
	};

	for (const s of globals(ws)) {
		const list = words(s.node);
		const texts = list.map((n) => s.text.slice(n.from, n.to));
		const lock: CostLock | null = list.some((n) => MACRO.test(n.name))
			? 'macro'
			: isShared(ws, s.at.file)
				? 'shared'
				: null;
		if (s.node.name === 'MacroCallStatement') calls.push(s.at);
		else if (s.keyword === 'account') account(s, null, s.at);
		else if (s.keyword === 'supplement') {
			if (texts[0] !== 'account') continue;
			const owner = byId.get(texts[1] ?? '');
			if (owner) body(s, owner, s.at);
			else hidden ??= 'macro';
		} else {
			const first = list[0];
			const value = first ? { file: s.at.file, from: first.from, to: first.to } : null;
			const line = { at: s.at, value, lock, ids: texts[0] === '-' ? null : texts };
			(s.keyword === 'balance' ? balances : rates).push(line);
		}
	}
	const macros = (keywords: string[]): CostLock | null =>
		mayWrite(ws, index, calls, keywords).length > 0 ? 'macro' : null;
	const last = balances.at(-1);
	const [cost, revenue] = last?.ids ?? [];
	const rows = accounts.map((a) => (groups.has(a.id) ? { ...a, group: true } : a));
	return {
		accounts: rows,
		byId: new Map(rows.map((a) => [a.id, a])),
		balances,
		rates,
		hidden: hidden ?? macros(['account', 'balance', 'include']),
		hiddenRate: macros(['rate', 'include']),
		on:
			cost !== undefined && revenue !== undefined && byId.has(cost) && byId.has(revenue)
				? { cost, revenue }
				: null,
	};
}

/** Which of the two of `balance` an account is in. */
export function sideOf(p: PlanCosts, id: string): 'cost' | 'revenue' | null {
	const top = p.byId.get(id)?.top;
	return !p.on || top === undefined
		? null
		: top === p.on.cost
			? 'cost'
			: top === p.on.revenue
				? 'revenue'
				: null;
}

/** The first account under `top` a task read at `at` can be charged to. */
export const firstUsable = (
	ws: WorkspaceSnapshot,
	p: PlanCosts,
	top: string,
	at: SourceRange | null = null,
): Account | null =>
	p.accounts.find((a) => a.top === top && !a.group && !a.people && (!at || before(ws, a.at, at))) ??
	null;
