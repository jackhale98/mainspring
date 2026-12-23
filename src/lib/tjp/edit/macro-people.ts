// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Where a macro puts a person on a task, which no edit can change (replace-person.ts). A macro call is
 * expanded as TaskJuggler does (MacroTable#resolve): `${name "a"}` with `${1}` in the body, calls inside
 * it, `$${` for a plain `${`. A call counts when its text allocates the person, or names them inside
 * an `allocate` statement, as a person or an alternative; one that names them as a manager or in a
 * note does not, nor does a macro nobody calls.
 *
 * What cannot be known counts inside an `allocate` statement: a macro that is not defined, `$(NAME)` of
 * the environment, or macros nested too deep. Of a macro defined twice every definition is tried.
 *
 * An `allocate` that does not parse is such a place too where the error names them: the index reads
 * nobody there. The grammar has one that TaskJuggler takes, `purge act:allocate allocate ana`.
 */
import type { SyntaxNode } from '@lezer/common';
import { isTrivia, tokenizeTjp } from '../grammar/tokens';
import type { ResourceId, SourceRange, SymbolIndex, TextOnlyReason } from '../index';
import { enclosingStatement } from '../tree';
import type { EditContext, RefusalReason } from './types';

/** Something an edit cannot change, and why. */
export interface Place {
	readonly reason: RefusalReason;
	readonly at: SourceRange;
	readonly textOnly?: TextOnlyReason;
}

const CALL = /\$\{\s*(\??)([A-Za-z_]\w*)((?:\s*"(?:\\"|[^"])*")*)\s*\}|\$\([A-Za-z_]\w*\)|\$\{/g;
const DEEP = 10;
/** Stands for text that cannot be known; no token of TaskJuggler holds it. */
const UNKNOWN = '\u0001';

/** `text` with its macro calls expanded, by the `nth` definition of each macro. */
function expand(index: SymbolIndex, text: string, nth: number, depth = 0): string {
	return text.replace(CALL, (_all, maybe?: string, name?: string, args?: string) => {
		const defs = name === undefined ? undefined : index.macros.get(name);
		const def = defs?.[Math.min(nth, defs.length - 1)];
		if (!def) return maybe ? '' : UNKNOWN;
		if (depth >= DEEP) return UNKNOWN;
		const given = [name, ...[...(args ?? '').matchAll(/"((?:\\"|[^"])*)"/g)].map((m) => m[1])];
		const body = def.text
			.replace(/(^|[^$])\$\{(\d+)\}/g, (all: string, before: string, n: string) => {
				const arg = given[Number(n)];
				return arg === undefined ? all : before + arg;
			})
			.replace(/\$\$\{/g, () => '${');
		return expand(index, body, nth, depth + 1);
	});
}

/** How often the `allocate` statements of a text name `id`, or something unknown. */
function named(text: string, id: ResourceId): number {
	const words = tokenizeTjp(`${text}\n`)
		.filter((t) => !isTrivia(t.kind))
		.map((t) => text.slice(t.from, t.to));
	let n = 0;
	let depth = 0;
	/** Outside an `allocate`, before one of its people, or after one. */
	let state: 'out' | 'before' | 'after' = 'out';
	words.forEach((w, i) => {
		if (state === 'after' && depth === 0 && w !== '{') state = w === ',' ? 'before' : 'out';
		else if (state !== 'out') {
			if (w === '{') depth++;
			else if (w === '}') depth--;
			else if (w === id || w.includes(UNKNOWN)) n++;
			if (depth === 0) state = 'after';
		}
		if (state === 'out' && w === 'allocate' && words[i - 1] !== 'purge') state = 'before';
	});
	return n;
}

function allocateAround(node: SyntaxNode): SyntaxNode | null {
	for (let s = enclosingStatement(node); s; s = s.parent && enclosingStatement(s.parent))
		if (s.name === 'AllocateStatement') return s;
	return null;
}

/** What puts `id` on a task where no edit can change it (module comment). */
export function hiddenPlaces(ctx: EditContext, id: ResourceId): Place[] {
	const { ws, index } = ctx;
	const tries = Math.max(1, ...[...index.macros.values()].map((d) => d.length));
	const out: Place[] = [];
	for (const path of new Set(index.visits.map((v) => v.file))) {
		const file = ws.files.get(path);
		if (!file) continue;
		/** The end of the last place found: a statement and the call in it are two ranges. */
		let last = -1;
		for (const { reason, at } of index.textOnly(path)) {
			if (reason !== 'macro-call' && reason !== 'env-var' && reason !== 'syntax-error') continue;
			const list = allocateAround(file.tree.resolveInner(at.from, 1));
			if (reason === 'syntax-error') {
				const words = file.text.sliceString(at.from, at.to).split(/[^\w.]+/);
				if (list && words.includes(id)) out.push({ reason: 'text-only', at, textOnly: reason });
				continue;
			}
			const { from, to } = list ?? at;
			if (from < last) continue;
			const text = file.text.sliceString(from, to);
			const plain = named(text.replace(CALL, '_'), id);
			let hit: string | null = null;
			for (let nth = 0; nth < tries && hit === null; nth++) {
				const full = expand(index, text, nth);
				if (named(full, id) > plain) hit = full;
			}
			if (hit === null) continue;
			last = to;
			const place = { file: path, from, to };
			if (list) out.push({ reason: 'text-only', at: place, textOnly: reason });
			else if (/\b(?:task|supplement)\b/.test(hit))
				out.push({ reason: 'text-only', at: place, textOnly: 'expanded-only' });
			else out.push({ reason: 'macro-in-body', at: place });
		}
	}
	return out;
}
