// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the text says about the costs of each task, as TaskJuggler reads it (the rules are in costs-model.ts):
 * its own statements, the accounts it has from above, and those that hold for it. Statements for another
 * scenario are not evaluated: they hide the account, as a macro call does that may write one (costs-macros.ts).
 */
import type { SyntaxNode } from '@lezer/common';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { AttrSite, SourceRange, SymbolIndex, TaskId, TaskSymbol } from '../index';
import { mayWrite, startsStatement } from './costs-macros';
import { MACRO, before, isShared, words } from './costs-model';
import type { CostLock } from './costs-types';
import { statementNode } from './layout';
import { fileText } from './lines';

/** The words in front of a macro call the parser took in. */
const args = (stmt: SyntaxNode): SyntaxNode[] => {
	const all = words(stmt);
	const call = all.findIndex((n) => MACRO.test(n.name));
	return call > 0 ? all.slice(0, call) : all;
};

export interface CostSite {
	readonly what: 'set' | 'purge' | 'charge';
	readonly at: SourceRange;
	/** The accounts of a chargeset. */
	readonly ids: readonly string[];
	/** The amount of a charge; the account of a chargeset with one. */
	readonly value: SourceRange | null;
	/** `onstart`, `perday`, ... */
	readonly when: string;
	readonly lock: CostLock | null;
	/** Why it does not say what it does: a macro in it, or another scenario before it. */
	readonly hides: CostLock | null;
}

/** A chargeset that holds for a task, and the task it is written in. */
export interface SetInForce {
	readonly from: TaskId;
	readonly site: CostSite;
}

export interface TaskFacts {
	/** Its own statements about costs, in reading order. */
	readonly own: readonly CostSite[];
	readonly inherited: readonly SetInForce[];
	readonly inForce: readonly SetInForce[];
	/** Why its account is unknown: a macro or another scenario's statement, here or above. */
	readonly unknown: CostLock | null;
	/** What it has from above. */
	readonly above: Above;
}

interface Above {
	readonly sets: readonly SetInForce[];
	readonly unknown: CostLock | null;
	/** Every statement and call with a say in it: the same ones give the same. */
	readonly trace: readonly { readonly from: TaskId; readonly at: SourceRange }[];
}

const KINDS: Readonly<Record<string, CostSite['what']>> = {
	chargeset: 'set',
	charge: 'charge',
	purge: 'purge',
};
export const COST_KEYWORDS: readonly string[] = ['chargeset', 'charge', 'purge', 'include'];

/** The facts of every task of a plan, each worked out when it is asked for. */
export class TaskCostsReader {
	readonly #facts = new Map<TaskId, TaskFacts>();
	readonly #sites = new Map<TaskId, CostSite[]>();
	constructor(
		readonly ws: WorkspaceSnapshot,
		readonly index: SymbolIndex,
	) {}

	/** The task's own statements, in reading order. */
	own(sym: TaskSymbol): readonly CostSite[] {
		let out = this.#sites.get(sym.id);
		if (!out) {
			out = sym.attrs.flatMap((a) => this.#site(a) ?? []);
			this.#sites.set(sym.id, out);
		}
		return out;
	}

	#site(a: AttrSite): CostSite | null {
		const what = KINDS[a.keyword];
		if (!what) return null;
		const file = this.ws.files.get(a.statement.file);
		const node = file && statementNode(file, a.statement);
		const text = file ? fileText(file) : '';
		const list = node ? args(node) : [];
		const texts = list.map((n) => text.slice(n.from, n.to));
		if (what === 'purge' && texts[0] !== 'chargeset') return null;
		const top = this.index.scenarios[0]?.id ?? null;
		const ids = what === 'set' ? texts.filter((t) => /^[A-Za-z_]/.test(t)) : [];
		const lock: CostLock | null =
			!node || (a.textOnly && a.textOnly.reason !== 'opaque')
				? 'macro'
				: isShared(this.ws, a.statement.file)
					? 'shared'
					: a.scenario !== null && a.scenario !== top
						? 'scenario'
						: what === 'set' && list.length > 1
							? 'split'
							: what === 'charge' && !/^on(start|end)$|^perday$/.test(texts[1] ?? '')
								? 'unit'
								: null;
		const first = list[0];
		const value = first ? { file: a.statement.file, from: first.from, to: first.to } : null;
		const free = lock === 'macro' && node && a.textOnly?.reason === 'macro-call';
		const hides =
			lock === 'scenario' ||
			(lock === 'macro' && !(free && this.#ends(a.statement.file, node, texts)))
				? lock
				: null;
		return { what, at: a.statement, ids, value, when: texts[1] ?? '', lock, hides };
	}

	/** Whether the macro calls in a statement come after all it says, and say nothing about costs. */
	#ends(file: string, node: SyntaxNode, texts: readonly string[]): boolean {
		const calls = words(node)
			.slice(texts.length)
			.map((n) => ({ file, from: n.from, to: n.to }));
		const [first] = calls;
		return (
			!!first &&
			/^[A-Za-z_]\w*( \d[\d.]* ?%)?( , [A-Za-z_]\w*( \d[\d.]* ?%)?)*$|^\d\S* [a-z]+$/.test(
				texts.join(' '),
			) &&
			startsStatement(this.ws, this.index, first) &&
			mayWrite(this.ws, this.index, calls, COST_KEYWORDS).length === 0
		);
	}

	/** The task's own statements and calls that hide its account. */
	hidden(sym: TaskSymbol): readonly SourceRange[] {
		const sites = this.own(sym).filter((s) => s.what !== 'charge' && s.hides);
		const calls = mayWrite(this.ws, this.index, sym.bodyMacroCalls, COST_KEYWORDS);
		return [...sites.map((s) => s.at), ...calls];
	}

	/** What holds after the task's statements read before `until` (all of them without it). */
	#after(sym: TaskSymbol, until: SourceRange | null): Above {
		const above = this.#above(sym);
		let { sets, unknown } = above;
		const read = (at: SourceRange): boolean => !until || before(this.ws, at, until);
		const own = this.own(sym).filter((s) => s.what !== 'charge' && read(s.at));
		for (const s of own) {
			if (s.hides) unknown ??= s.hides;
			else if (s.what === 'purge') sets = [];
			else sets = [...sets, { from: sym.id, site: s }];
		}
		const calls = mayWrite(this.ws, this.index, sym.bodyMacroCalls, COST_KEYWORDS).filter(read);
		if (calls.length > 0) unknown ??= 'macro';
		const said = [...own.map((s) => s.at), ...calls].map((at) => ({ from: sym.id, at }));
		return { sets, unknown, trace: [...above.trace, ...said] };
	}

	#above(sym: TaskSymbol): Above {
		const up = sym.parent === null ? undefined : this.index.tasks.get(sym.parent);
		return up ? this.#after(up, sym.decl.header) : { sets: [], unknown: null, trace: [] };
	}

	of(sym: TaskSymbol): TaskFacts {
		let f = this.#facts.get(sym.id);
		if (!f) {
			const { sets, unknown } = this.#after(sym, null);
			const above = this.#above(sym);
			f = { own: this.own(sym), inherited: above.sets, inForce: sets, unknown, above };
			this.#facts.set(sym.id, f);
		}
		return f;
	}
}

const readers = new WeakMap<SymbolIndex, TaskCostsReader>();

export function costsOf(ws: WorkspaceSnapshot, index: SymbolIndex): TaskCostsReader {
	let r = readers.get(index);
	if (!r) readers.set(index, (r = new TaskCostsReader(ws, index)));
	return r;
}

export const idsOf = (sets: readonly SetInForce[]): string[] => sets.flatMap((s) => s.site.ids);

/** The same accounts in the same way: the text of the sets, which holds the shares too. */
export function sameSets(
	a: { ws: WorkspaceSnapshot; sets: readonly SetInForce[] },
	b: { ws: WorkspaceSnapshot; sets: readonly SetInForce[] },
): boolean {
	const key = (x: typeof a): string => x.sets.map((s) => setText(x.ws, s.site)).join(';');
	return key(a) === key(b);
}

/** What a chargeset says, behind the keyword, without comments. */
export function setText(ws: WorkspaceSnapshot, site: CostSite): string {
	const file = ws.files.get(site.at.file);
	const node = file && statementNode(file, site.at);
	if (!file || !node) return '';
	const text = fileText(file);
	return args(node)
		.map((n) => text.slice(n.from, n.to))
		.join(' ')
		.replace(/ (%|,)/g, '$1');
}
