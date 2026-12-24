// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The comments of a statement both sides added alike (types.ts rule 3: it is added once). The merge keeps
 * the copy that has the comments of both, so that nothing anybody wrote goes without a word. When each side
 * has one the other lacks, there is no such copy: the two are a conflict, comments included.
 */
import type { SyntaxNode } from '@lezer/common';

const COMMENTS: ReadonlySet<string> = new Set(['LineComment', 'BlockComment']);

/** The comments between a statement and what stands before it, but for one that ends that one's line. */
export function commentsAbove(st: SyntaxNode, text: string): SyntaxNode[] {
	const out: SyntaxNode[] = [];
	let n = st.prevSibling;
	for (; n && COMMENTS.has(n.name); n = n.prevSibling) out.unshift(n);
	const end = n?.to;
	if (end === undefined) return out;
	const apart = (from: number, to: number): boolean => text.slice(from, to).includes('\n');
	return out.filter((c) => apart(end, c.from) || !apart(c.to, st.from));
}

/** What the comments above a statement and after it on its line say. */
function saidOf(st: SyntaxNode, text: string): string[] {
	const out = commentsAbove(st, text);
	for (let n = st.nextSibling; n && COMMENTS.has(n.name); n = n.nextSibling) {
		if (text.slice(st.to, n.from).includes('\n')) break;
		out.push(n);
	}
	return out.map((c) => text.slice(c.from, c.to).trim());
}

/** The side whose copy has the comments of both (ours when they are alike); null when neither has. */
export function fuller(ours: SyntaxNode, a: string, theirs: SyntaxNode, b: string): 1 | 2 | null {
	const [x, y] = [saidOf(ours, a), saidOf(theirs, b)];
	const has = (p: readonly string[], q: readonly string[]): boolean =>
		q.every((c) => p.includes(c));
	return has(x, y) ? 1 : has(y, x) ? 2 : null;
}
