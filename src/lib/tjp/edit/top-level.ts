// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Statements outside every declaration that the index does not keep: the `limits` people inherit
 * (limits.ts) and the `shift` declarations (shifts.ts).
 */
import type { SyntaxNode } from '@lezer/common';
import type { SourceRange } from '../index';
import { statementKeyword, statementsIn } from '../tree';
import { compareParseOrder } from '../../workspace/include-order';
import { fileText } from './layout';
import { refused, type EditContext, type Refused } from './types';

/** The statements at the top level of the plan's files that `is` takes, in reading order. */
function top({ ws }: EditContext, is: (s: SyntaxNode, text: string) => boolean): SourceRange[] {
	const out: SourceRange[] = [];
	for (const path of new Set(ws.includes.order)) {
		const file = ws.files.get(path);
		if (!file || file.top !== 'global') continue;
		const text = fileText(file);
		for (const s of statementsIn(file.tree.topNode))
			if (is(s, text)) out.push({ file: path, from: s.from, to: s.to });
	}
	return out.sort((a, b) => compareParseOrder(ws.includes, a, b, 'first'));
}

/** Those with this keyword. */
export const topStatements = (ctx: EditContext, keyword: string): SourceRange[] =>
	top(ctx, (s, text) => statementKeyword(s, text) === keyword);

/** `macro-in-body` when a macro called out there may write a `keyword` statement, or null. */
export function topMacros(ctx: EditContext, keyword: string): Refused | null {
	const { macros } = ctx.index;
	const all = [...macros.values()].flat();
	if (!all.some((d) => d.words.has(keyword))) return null;
	const at = top(ctx, (s, text) => {
		if (s.name !== 'MacroCallStatement') return false;
		const name = /^\$\{\??\s*(\w+)/.exec(text.slice(s.from, s.to))?.[1] ?? '';
		// A call inside a macro may lead to the one with the keyword.
		return (macros.get(name) ?? all).some((d) => d.nestedCalls || d.words.has(keyword));
	});
	return at.length > 0 ? refused('macro-in-body', at) : null;
}
