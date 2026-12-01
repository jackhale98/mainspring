// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The ends of a run inside a block's plan (keyed.ts; planned.ts; check.ts): each side's gap (the
 * run with what the plan left out at its place), the copies of identical additions and the held
 * statements taken off the run's ends, and the run merged as usual when the plan does not shape
 * it. These keep the merge from depending on which side is ours (swap.test.ts, the merge
 * property "swapping"), where the plan kept one copy, or held ours' statement, and left the
 * other side's out of its run.
 */
import type { BlockPlan } from './check';
import type { Element } from './elements';
import { emit, SIDES, textOf, type Cx, type Parent, type SideIx, type Tri } from './emit';
import type { Seq } from './keyed';
import type { IxRange } from './lines';
import type { Rng } from './out';
import { emitOne, held, holesIn, key } from './planned';

const whole = (e: Element): Rng => ({ from: e.from, to: e.to });

/**
 * Each side's elements between a run's neighbours in the given sequences: the run with the
 * statements the plan left out at its place (keyed.ts).
 */
export function gapsOf(given: Tri<Seq>, seqs: Tri<Seq>, ix: Tri<IxRange>): Tri<Element[]> {
	return SIDES.map((s) => {
		const els = given[s].els;
		const before = seqs[s].els[ix[s][0] - 1];
		const after = seqs[s].els[ix[s][1]];
		return els.slice(before ? els.indexOf(before) + 1 : 0, after ? els.indexOf(after) : els.length);
	}) as unknown as Tri<Element[]>;
}

/** A run to merge, its positions and gaps, and what is emitted after it (`twinEnds`). */
export interface Trimmed {
	readonly run: Tri<Element[]>;
	readonly pos: Tri<number>;
	readonly gaps: Tri<Element[]>;
	readonly post: ReadonlyArray<readonly [SideIx, Element]>;
}

/**
 * A run without what both sides added alike at its start and end when that holds an identical
 * addition the plan kept once (`BlockPlan.twins`): the copy kept is emitted there (the start now,
 * the end in `post`), outside any conflict over the rest, as the merge does with lines equal on
 * both sides, and the rest is merged. Without this the copy left out was missing from its side's
 * run, so a conflict over the rest held the kept copy on one side only, and the swapped merge
 * offered other texts (seed 1890115734; seed 1446471058, where one side deleted a block and the
 * other changed it, each adding the same task beside it). Where the base has the run (a change,
 * not only additions), only twins are taken off its ends. A run where no twin is at either end is
 * returned as it is.
 */
export function twinEnds(
	cx: Cx,
	run: Tri<Element[]>,
	pos: Tri<number>,
	gaps: Tri<Element[]>,
	plan: BlockPlan | undefined,
): Trimmed {
	const as: Trimmed = { run, pos, gaps, post: [] };
	if (!plan) return as;
	// Each side's run with the copies left out whose kept copy is in the other side's run.
	const side = (s: 1 | 2): Element[] => {
		const other: SideIx = s === 1 ? 2 : 1;
		const kept = new Set(run[other].map((e) => key(other, e)));
		return gaps[s].filter((e) => run[s].includes(e) || kept.has(plan.twins.get(key(s, e)) ?? ''));
	};
	const [a, b] = [side(1), side(2)];
	interface Pair {
		readonly x: Element;
		readonly y: Element;
		/** The copy emitted. */
		readonly s: SideIx;
		readonly e: Element;
		readonly twin: boolean;
	}
	/** Ours' `x` and theirs' `y` as one copy, or null when they are not alike. */
	const pair = (x: Element, y: Element): Pair | null => {
		const [kx, ky] = [key(1, x), key(2, y)];
		if (plan.twins.get(kx) === ky) return { x, y, s: 2, e: y, twin: true };
		if (plan.twins.get(ky) === kx) return { x, y, s: 1, e: x, twin: true };
		if (plan.drops.has(kx) || plan.drops.has(ky) || run[0].length > 0) return null;
		const same = textOf(cx, 1, whole(x)) === textOf(cx, 2, whole(y));
		return same ? { x, y, s: 1, e: x, twin: false } : null;
	};
	const pre: Pair[] = [];
	while (pre.length < Math.min(a.length, b.length)) {
		const r = pair(a[pre.length] as Element, b[pre.length] as Element);
		if (!r) break;
		pre.push(r);
	}
	const post: Pair[] = [];
	while (post.length < Math.min(a.length, b.length) - pre.length) {
		const r = pair(
			a[a.length - 1 - post.length] as Element,
			b[b.length - 1 - post.length] as Element,
		);
		if (!r) break;
		post.unshift(r);
	}
	if (![...pre, ...post].some((r) => r.twin)) return as;
	const ends = new Set([...pre, ...post].flatMap((r) => [r.x, r.y]));
	const rest = SIDES.map((s) => run[s].filter((e) => !ends.has(e))) as unknown as Tri<Element[]>;
	// Where a side's rest starts: its first element, else the first of the end it shares, else
	// the end of the start it shares.
	const start = (s: 1 | 2): number => {
		const pick = (r: Pair): Element => (s === 1 ? r.x : r.y);
		const first = rest[s][0] ?? (post[0] ? pick(post[0]) : undefined);
		if (first) return first.from;
		const last = pre[pre.length - 1];
		return last ? pick(last).to : pos[s];
	};
	for (const r of pre) emit(cx, r.s, whole(r.e));
	return {
		run: rest,
		pos: [pos[0], start(1), start(2)],
		gaps,
		post: post.map((r) => [r.s, r.e] as const),
	};
}

/**
 * The run a plan does not shape, to merge as usual (keyed.ts `runMerge`); marks the plan failed
 * when the run still holds a statement the plan holds or leaves out.
 * - Ours' held statements at the run's start or end are taken off it, each its own conflict
 *   (the start now, the end in `post`, before what `twinEnds` left there): one side's addition
 *   held against the other's beside a run that conflicts on other statements is that conflict
 *   and the hold, whichever side is ours (seed 155298), not the whole block one way round.
 * - Where the base has the run, each side's run takes back the copies of identical additions
 *   the plan left out of its gap whose kept copy is in the other side's run (when they sit among
 *   the run's elements): a conflict over the run then offers each side as it wrote it, with its
 *   own copy, so either choice keeps one copy and the region does not depend on which copy the
 *   plan kept (seed 1525194756). `twinEnds` already took such copies off the run's ends, outside
 *   the conflict; inside the run they cannot leave it without splitting the region.
 */
export function asUsual(
	cx: Cx,
	given: Tri<Seq>,
	t: Trimmed,
	plan: BlockPlan,
	parent: Parent,
): Trimmed {
	const ours = t.run[1];
	let i = 0;
	while (i < ours.length && held(plan, ours[i])) i++;
	let j = ours.length;
	while (j > i && held(plan, ours[j - 1])) j--;
	const trimmed: Tri<Element[]> = [t.run[0], ours.slice(i, j), t.run[2]];
	const off = new Set([...ours.slice(0, i), ...ours.slice(j)]);
	const back = new Set<Element>();
	const run = SIDES.map((s) => {
		if (s === 0 || trimmed[0].length === 0) return trimmed[s];
		const other: SideIx = s === 1 ? 2 : 1;
		const kept = new Set(trimmed[other].map((e) => key(other, e)));
		const twin = (e: Element): boolean => kept.has(plan.twins.get(key(s, e)) ?? '');
		const gap = t.gaps[s].filter((e) => !off.has(e));
		const ins = gap.map((e) => trimmed[s].includes(e) || twin(e));
		const lo = ins.indexOf(true);
		const hi = ins.lastIndexOf(true);
		if (lo < 0 || ins.slice(lo, hi + 1).includes(false)) return trimmed[s];
		const out = gap.slice(lo, hi + 1);
		for (const e of out) if (!trimmed[s].includes(e)) back.add(e);
		return out;
	}) as unknown as Tri<Element[]>;
	if (
		run[1].some((e) => held(plan, e)) ||
		SIDES.some((s) => holesIn(given[s], run[s], plan, s, back))
	) {
		plan.failed = true;
	}
	for (const e of ours.slice(0, i)) emitOne(cx, 1, e, t.pos, parent, plan);
	const after = ours.slice(j);
	const pos: Tri<number> = [
		t.pos[0],
		run[1][0]?.from ?? after[0]?.from ?? (i > 0 ? (ours[i - 1] as Element).to : t.pos[1]),
		t.pos[2],
	];
	const post = [...after.map((e) => [1, e] as const), ...t.post];
	return { run, pos, gaps: t.gaps, post };
}

/** Emits what follows a run (`Trimmed.post`): a held statement as its conflict. */
export function emitPost(cx: Cx, t: Trimmed, parent: Parent, plan: BlockPlan | undefined): void {
	for (const [s, e] of t.post) {
		if (plan) emitOne(cx, s, e, t.pos, parent, plan);
		else emit(cx, s, whole(e));
	}
}
