// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A text with its macro calls expanded, as TaskJuggler does (MacroTable#resolve): `${name "a"}` with
 * `${1}` in the body, calls inside it, `$${` for a plain `${`. For what an edit has to know and cannot
 * change: the people (macro-people.ts) and the dependencies (dep-macros.ts) a macro brings.
 */
import type { MacroDef, SymbolIndex } from '../index';

export const CALL =
	/\$\{\s*(\??)([A-Za-z_]\w*)((?:\s*"(?:\\"|[^"])*")*)\s*\}|\$\([A-Za-z_]\w*\)|\$\{/g;
const DEEP = 10;
/** Stands for text that cannot be known; no token of TaskJuggler holds it. */
export const UNKNOWN = '\u0001';

/** `text` with its macro calls expanded; `choose`: which of a macro's definitions, in reading order. */
export function expand(
	index: SymbolIndex,
	text: string,
	choose: (defs: readonly MacroDef[]) => MacroDef | undefined,
	depth = 0,
): string {
	return text.replace(CALL, (_all, maybe?: string, name?: string, args?: string) => {
		const defs = name === undefined ? undefined : index.macros.get(name);
		const def = defs && choose(defs);
		if (!def) return maybe ? '' : UNKNOWN;
		if (depth >= DEEP) return UNKNOWN;
		const given = [name, ...[...(args ?? '').matchAll(/"((?:\\"|[^"])*)"/g)].map((m) => m[1])];
		const body = def.text
			.replace(/(^|[^$])\$\{(\d+)\}/g, (all: string, before: string, n: string) => {
				const arg = given[Number(n)];
				return arg === undefined ? all : before + arg;
			})
			.replace(/\$\$\{/g, () => '${');
		return expand(index, body, choose, depth + 1);
	});
}
