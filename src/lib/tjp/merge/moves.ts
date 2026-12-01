// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Moves inside a widened hunk (keyed.ts): a statement one side moved while the other side changed
 * the hunk too makes the hunk one conflict of whole elements, as token diff3 would read the move
 * as a delete and an add, losing the other side's edit of it or declaring it twice.
 */
import { diffIndices } from 'node-diff3';
import { declsOf, elementAt } from './elements';
import { textOf, type Cx, type SideIx, type Tri } from './emit';
import type { Seq } from './keyed';

/**
 * Statement tokens of side `x` that sit elsewhere among those it shares with the base: tokens
 * that occur once in each. Besides a value slot that is unique (`\u0003`), that is a statement
 * known by its text (`\u0002`, a repeatable one such as `flags a`, or any where a slot occurs
 * twice): a single-valued statement moved past one (`note` after `flags a`) while the other side
 * changed it in place left the old copy and the moved one in "Take mine" (T6 review round 5).
 */
export function movedOn(o: readonly string[], x: readonly string[]): Set<string> {
	const once = (t: readonly string[]): Set<string> => {
		const n = new Map<string, number>();
		for (const k of t) n.set(k, (n.get(k) ?? 0) + 1);
		return new Set([...n].filter(([k, c]) => c === 1 && /^[\u0002\u0003]/.test(k)).map(([k]) => k));
	};
	const [so, sx] = [once(o), once(x)];
	const shared = (t: readonly string[]): string[] => t.filter((k) => so.has(k) && sx.has(k));
	const out = new Set<string>();
	for (const h of diffIndices(shared(o), shared(x))) for (const k of h.buffer2Content) out.add(k);
	return out;
}

/**
 * Tasks and resources (unique ones) that side `x` declares inside another element than the base
 * does: a block moved into another block (review L4).
 */
function movedAcross(cx: Cx, seqs: Tri<Seq>, t: Tri<string[]>, x: 1 | 2): Set<string> {
	const out = new Set<string>();
	const d0 = declsOf(cx.sides[0].tree, cx.sides[0].text);
	const dx = declsOf(cx.sides[x].tree, cx.sides[x].text);
	const inside = (s: SideIx, at: number | undefined): number =>
		at === undefined || at < seqs[s].start || at >= seqs[s].end ? -1 : elementAt(seqs[s].els, at);
	for (const [k, at] of d0) {
		const i = inside(0, at);
		if (i < 0) continue;
		const j = inside(x, dx.get(k));
		if (j >= 0 && t[0][i] !== t[x][j]) out.add(k);
	}
	return out;
}

/**
 * Whether a statement moved on one side while the other side changed the hunk too (or moved it as
 * well). Token diff3 sees a move as a delete and an add, which would lose the other side's edit
 * of it or declare it twice; the hunk is one line conflict of whole elements instead.
 */
export function moved(cx: Cx, seqs: Tri<Seq>, t: Tri<string[]>): boolean {
	const ma = new Set([...movedOn(t[0], t[1]), ...movedAcross(cx, seqs, t, 1)]);
	const mb = new Set([...movedOn(t[0], t[2]), ...movedAcross(cx, seqs, t, 2)]);
	if (ma.size === 0 && mb.size === 0) return false;
	const text = (s: SideIx): string => textOf(cx, s, { from: seqs[s].start, to: seqs[s].end });
	if (ma.size > 0 && mb.size > 0) return true;
	return text(ma.size > 0 ? 2 : 1) !== text(0);
}
