// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Which macro calls may write a statement about costs (ADR-0030). `checkBodyMacros` (lists.ts) takes every call
 * with an argument or a call in it for one that may write anything. For costs that is too much: a macro that
 * declares a task from its arguments would lock the amounts of the group it is called in. Here a call counts
 * only when one of the words is in its arguments, in the macro's text, or in that of a macro it calls. One
 * the plan does not define counts, and so does one whose name, or part of whose text, comes from elsewhere
 * (`$(ENV)`, `${${1}}`).
 */
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { SourceRange, SymbolIndex } from '../index';

const CALL = /\$\{(\?)?\s*([A-Za-z_]\w*)/g;
const UNREADABLE = /\$\(|\$\{\??\s*\$/;

/**
 * Whether what a call writes begins with a word, so that it cannot go on with the account of a `chargeset` in
 * front of it (`, other 30%`). The parser takes a call behind a statement for a part of it.
 */
export function startsStatement(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	call: SourceRange,
): boolean {
	const s = ws.files.get(call.file)?.text.sliceString(call.from, call.to) ?? '';
	const defs = index.macros.get(/^\$\{\s*([A-Za-z_]\w*)/.exec(s)?.[1] ?? '');
	return !!defs && defs.every((d) => /^\s*[a-z]\w*\s/i.test(d.text));
}

/** The calls among `calls` that may write one of `words` (module comment). */
export function mayWrite(
	ws: WorkspaceSnapshot,
	index: SymbolIndex,
	calls: readonly SourceRange[],
	words: readonly string[],
): SourceRange[] {
	if (calls.length === 0) return [];
	const word = new RegExp(`\\b(${words.join('|')})\\b`);
	const seen = new Map<string, boolean>();
	const text = (s: string): boolean =>
		UNREADABLE.test(s) ||
		word.test(s) ||
		[...s.matchAll(CALL)].some(([, optional, name = '']) => macro(name, !!optional));
	const macro = (name: string, optional: boolean): boolean => {
		const defs = index.macros.get(name);
		if (!defs) return !optional;
		const known = seen.get(name);
		if (known !== undefined) return known;
		seen.set(name, false);
		const out = defs.some((d) => text(d.text));
		seen.set(name, out);
		return out;
	};
	return calls.filter((c) => {
		const s = ws.files.get(c.file)?.text.sliceString(c.from, c.to) ?? '';
		return !s.startsWith('${') || text(s);
	});
}
