// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the texts of one version of a plan say about costs, for the merge (charges.ts): the accounts, and for
 * every task its own statements and the accounts it has from above. The rules of TaskJuggler are those of
 * tjp/edit/costs-model.ts; this reads them from the merge's own trees, without a workspace or an index, as the
 * merge has four versions and a budget of milliseconds.
 *
 * - The files are read in TaskJuggler's order from the entry, each `include` where it stands. An include in
 *   a task's body, a macro call that may write a cost statement, and a statement for another scenario are
 *   `hidden`: a set whose meaning is its text.
 * - A set is written as its text without blanks and comments: `labor`, `labor 30%, other 70%`.
 */
import type { SyntaxNode, Tree } from '@lezer/common';
import { pathLookup, resolveIncludePath, type WorkspacePath } from '../../workspace/paths';
import { wordFinder } from '../edit/costs-macros';
import { bodyOf, statementHead, statementsIn } from '../tree';
import { parseString } from '../values/string-literal';
import type { Rng } from './out';
import type { Files } from './types';

export interface Account {
	readonly id: string;
	readonly parent: string | null;
	readonly top: string;
	group: boolean;
	people: boolean;
	readonly file: WorkspacePath;
	readonly at: Rng;
}

/** One cost statement of a task. */
export interface Said {
	readonly what: 'set' | 'purge' | 'charge' | 'hidden';
	/** Without blanks and comments: the accounts of a set, the whole statement of the others. */
	readonly text: string;
	readonly file: WorkspacePath;
	readonly at: Rng;
}

export interface CostTask {
	readonly id: string;
	readonly parent: CostTask | null;
	readonly file: WorkspacePath;
	readonly block: Rng;
	/** Behind the `{` of the block, or its end when it has no body. */
	readonly start: number;
	readonly bare: boolean;
	/** The sets it has from above. */
	readonly above: readonly string[];
	readonly own: Said[];
	/** The sets that hold for it. */
	sets: readonly string[];
}

export interface CostModel {
	readonly accounts: ReadonlyMap<string, Account>;
	/** Second declarations of an id. */
	readonly twice: readonly Account[];
	/** In reading order. A task declared twice is here twice, and in `tasks` once. */
	readonly list: readonly CostTask[];
	readonly tasks: ReadonlyMap<string, CostTask>;
	/** The two accounts of the last `balance`. */
	readonly balance: readonly string[];
}

const WORDS = ['chargeset', 'charge', 'purge', 'include'];
/** The statements that can say something about costs. */
const COSTLY = /^(Opaque|MacroCall|Include)Statement$/;
/** Statements walked between two pauses (types.ts rule 5). */
const STEP = 400;

/** Marks a set the text does not show. */
export const HIDDEN = '?';

const SHARE = /^(Integer|Float|Number|Percent|Duration)/;

/** The words a cost statement has: the parser takes everything up to the next keyword it knows. */
function argsOf(what: 'set' | 'charge', stmt: SyntaxNode): SyntaxNode[] {
	const out: SyntaxNode[] = [];
	let n = statementHead(stmt)?.nextSibling ?? null;
	const next = (): void => {
		do n = n?.nextSibling ?? null;
		while (n && /Comment$/.test(n.name));
	};
	if (n && /Comment$/.test(n.name)) next();
	if (what === 'charge') {
		for (; n && out.length < 2; next()) out.push(n);
		return out;
	}
	for (let comma = true; n; next()) {
		if (n.name === 'Comma') comma = true;
		else if (n.name === 'Identifier' && comma) comma = false;
		else if (!SHARE.test(n.name)) break;
		out.push(n);
	}
	return out;
}

/** The ids a set names. */
export const idsIn = (set: string): string[] =>
	set.startsWith(HIDDEN) ? [] : (set.match(/[A-Za-z_]\w*/g) ?? []);

/** Reads a version from its entry file; `treeOf` gives the tree of a file's text. */
export function* readCosts(
	files: Files,
	entry: WorkspacePath,
	treeOf: (file: WorkspacePath, text: string) => Generator<void, Tree, void>,
): Generator<void, CostModel, void> {
	const accounts = new Map<string, Account>();
	const twice: Account[] = [];
	const list: CostTask[] = [];
	const tasks = new Map<string, CostTask>();
	const macros = new Map<string, string[]>();
	const lookup = pathLookup(files.keys());
	const writes = wordFinder((name) => macros.get(name), WORDS);
	let balance: string[] = [];
	let walked = 0;

	function* read(file: WorkspacePath, prefix: string, chain: readonly string[]): Generator<void> {
		const text = files.get(file) ?? '';
		const tree = yield* treeOf(file, text);
		yield;
		const slice = (n: Rng): string => text.slice(n.from, n.to);
		const rng = (n: Rng): Rng => ({ from: n.from, to: n.to });
		const wordAt = (n: SyntaxNode | null | undefined): string => (n ? slice(n) : '');

		const account = (stmt: SyntaxNode, parent: Account | null, people: boolean): void => {
			const id = wordAt(statementHead(stmt)?.nextSibling);
			if (!/^[A-Za-z_]\w*$/.test(id)) return;
			const top = parent?.top ?? id;
			const a: Account = {
				...{ id, parent: parent?.id ?? null, top, group: false, people },
				...{ file, at: rng(stmt) },
			};
			if (accounts.has(id)) twice.push(a);
			else accounts.set(id, a);
			inAccount(stmt, a);
		};
		const inAccount = (stmt: SyntaxNode, a: Account): void => {
			const body = bodyOf(stmt);
			for (const s of body ? statementsIn(body) : []) {
				const word = wordAt(statementHead(s));
				if (word === 'aggregate') a.people = /resources/.test(slice(s));
				if (word !== 'account') continue;
				a.group = true;
				account(s, a, a.people);
			}
		};

		const say = (t: CostTask, stmt: SyntaxNode): void => {
			const add = (what: Said['what'], said: string, at: Rng): void => {
				t.own.push({ what, text: said, file, at: rng(at) });
				if (what === 'purge') t.sets = [];
				else if (what === 'set') t.sets = [...t.sets, said];
				else if (what === 'hidden') t.sets = [...t.sets, HIDDEN + said];
			};
			const macro = stmt.name === 'MacroCallStatement';
			const head = statementHead(stmt);
			const word = macro ? '' : wordAt(head);
			if (!macro && !WORDS.includes(word)) return;
			const all = slice(stmt).trim();
			if (macro) {
				if (writes(all)) add('hidden', all, stmt);
				return;
			}
			const prefixed = stmt.firstChild?.name === 'ScenarioPrefix';
			if (word === 'include') return add('hidden', all, stmt);
			if (word === 'purge') {
				const what = head?.nextSibling;
				if (what && slice(what) === 'chargeset')
					add(prefixed ? 'hidden' : 'purge', all, { from: stmt.from, to: what.to });
				return;
			}
			if (word !== 'chargeset' && word !== 'charge') return;
			const what = word === 'charge' ? 'charge' : 'set';
			const args = argsOf(what, stmt);
			const end = args.at(-1)?.to ?? stmt.to;
			const rest = text.slice(end, stmt.to);
			const said = args
				.map(slice)
				.join(' ')
				.replace(/ (%|,)/g, '$1');
			// The shares of a set, or an amount, may be a macro's, and what the parser took in may go on with it.
			const plain = !/\$/.test(said) && !(rest.includes('$') && (writes(rest) || goesOn(rest)));
			const at = { from: stmt.from, to: plain ? end : stmt.to };
			if (!prefixed && plain) add(what, what === 'set' ? said : `charge ${said}`, at);
			else if (what === 'charge') add('charge', all, at);
			else add('hidden', all, at);
		};
		/** Whether the first macro in `rest` may go on with the statement in front of it. */
		const goesOn = (rest: string): boolean => {
			const name = /\$\{\s*(\w+)/.exec(rest)?.[1] ?? '';
			return !macros.get(name)?.every((d) => /^\s*[a-z]\w*\s/i.test(d));
		};

		function* inTask(stmt: SyntaxNode, t: CostTask): Generator<void> {
			for (let s = bodyOf(stmt)?.firstChild ?? null; s; s = s.nextSibling) {
				if (s.name === 'TaskStatement') yield* task(s, t);
				else if (COSTLY.test(s.name)) say(t, s);
			}
		}
		function* task(stmt: SyntaxNode, parent: CostTask | null): Generator<void> {
			if (++walked % STEP === 0) yield;
			const own = wordAt(stmt.getChild('Id')) || wordAt(stmt.getChild('Name'));
			const up = parent ? parent.id : prefix;
			const body = bodyOf(stmt);
			const above = parent?.sets ?? tasks.get(prefix)?.sets ?? [];
			const t: CostTask = {
				...{ id: up ? `${up}.${own}` : own, parent: parent ?? tasks.get(prefix) ?? null },
				...{ file, block: rng(stmt), start: body ? body.from + 1 : stmt.to, bare: !body },
				...{ above, own: [], sets: above },
			};
			list.push(t);
			if (!tasks.has(t.id)) tasks.set(t.id, t);
			yield* inTask(stmt, t);
		}

		for (let s = tree.topNode.firstChild; s; s = s.nextSibling) {
			if (s.name === 'TaskStatement') yield* task(s, null);
			else if (s.name === 'MacroStatement') {
				const name = wordAt(s.getChild('Identifier'));
				const body = wordAt(s.getChild('MacroBody')).slice(1, -1);
				macros.set(name, [...(macros.get(name) ?? []), body]);
			} else if (s.name === 'SupplementStatement') {
				const ref = wordAt(s.getChild('Ref'));
				const kind = wordAt(s.getChild('SupplementKind'));
				const a = kind === 'account' ? accounts.get(ref) : undefined;
				const t = kind === 'task' ? tasks.get(prefix ? `${prefix}.${ref}` : ref) : undefined;
				if (a) inAccount(s, a);
				if (t) yield* inTask(s, t);
			} else if (s.name === 'IncludeStatement') {
				const name = parseString(wordAt(statementHead(s)?.nextSibling));
				const to = name.ok ? resolveIncludePath(file, name.value, lookup) : null;
				if (!to?.ok || chain.includes(to.path)) continue;
				const more = /\btaskprefix\s+([\w.]+)/.exec(slice(s))?.[1];
				const under = more ? (prefix ? `${prefix}.${more}` : more) : prefix;
				yield* read(to.path, under, [...chain, to.path]);
			} else {
				const word = s.name === 'OpaqueStatement' ? wordAt(statementHead(s)) : '';
				if (word === 'account') account(s, null, false);
				else if (word === 'balance') balance = slice(s).split(/\s+/).slice(1, 3);
			}
		}
	}
	yield* read(entry, '', [entry]);
	return { accounts, twice, list, tasks, balance: balance[0] === '-' ? [] : balance };
}
