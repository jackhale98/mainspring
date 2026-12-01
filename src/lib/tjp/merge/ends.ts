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
import { declaresAhead, emitOne, held, holesIn, key } from './planned';

const whole = (e: Element): Rng => ({ from: e.from, to: e.to });

/** The statements (by `at`) of a side's elements; never '' (an element that is not one statement). */
const keysOf = (s: SideIx, els: readonly Element[]): Set<string> =>
	new Set(els.map((e) => key(s, e)).filter((k) => k !== ''));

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
		const kept = keysOf(other, run[other]);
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
 * The run a plan does not shape, to merge as usual (keyed.ts `runMerge`). The plan kept one copy
 * of each identical addition and held ours' side of each clash, leaving the other side's out; a
 * conflict over the run must not offer such a statement on one side only, or taking the other
 * side loses what both sides wrote (T6 review of the swap fixes). So:
 * - Each side's run takes back the copies the plan left out of its gap whose kept copy is in the
 *   other side's run, when they sit among the run's elements: the conflict then offers each side
 *   with its own copy (seed 1525194756). In a run both sides only added, only copies of equal
 *   text are taken back: `addedTwice` adds what both added alike once, by its text.
 * - Ours' held statements, and kept copies whose twin is not in the other side's run, are taken
 *   off the run's ends, each emitted outside the run's conflict (the start now, the end in `post`
 *   before what `twinEnds` left there; seed 155298, review blocker and C1).
 * - The plan fails (the block is one conflict, in either order) when such a statement is still
 *   inside the run, or a copy the plan left out lies inside a side's run.
 */
export function asUsual(
	cx: Cx,
	given: Tri<Seq>,
	t: Trimmed,
	plan: BlockPlan,
	parent: Parent,
): Trimmed {
	const said = (s: SideIx, e: Element): string => textOf(cx, s, { from: e.lead, to: e.to }).trim();
	const byKey = (s: SideIx): Map<string, Element> =>
		new Map(t.run[s].map((e) => [key(s, e), e] as const).filter(([k]) => k !== ''));
	const keyed: Tri<Map<string, Element>> = [new Map(), byKey(1), byKey(2)];
	const back = new Set<Element>();
	const taken = SIDES.map((s) => {
		if (s === 0) return t.run[0];
		const other: SideIx = s === 1 ? 2 : 1;
		const twin = (e: Element): boolean => {
			const kept = keyed[other].get(plan.twins.get(key(s, e)) ?? '');
			return !!kept && (t.run[0].length > 0 || said(s, e) === said(other, kept));
		};
		const gap = t.gaps[s];
		const ins = gap.map((e) => t.run[s].includes(e) || twin(e));
		const lo = ins.indexOf(true);
		const hi = ins.lastIndexOf(true);
		if (lo < 0 || ins.slice(lo, hi + 1).includes(false)) return t.run[s];
		const out = gap.slice(lo, hi + 1);
		for (const e of out) if (!t.run[s].includes(e)) back.add(e);
		return out;
	}) as unknown as Tri<Element[]>;
	// A kept copy whose twin the other side's run does not hold, or ours' held statement.
	const gone = SIDES.map((s) =>
		keysOf(
			s,
			taken[s].filter((e) => back.has(e)),
		),
	);
	const kept = new Map([...plan.twins].map(([g, k]) => [k, g]));
	const alone = (s: SideIx, e: Element): boolean => {
		const k = key(s, e);
		const other: SideIx = s === 1 ? 2 : 1;
		const twin = kept.get(k);
		if (twin !== undefined && !back.has(e)) return !gone[other]?.has(twin);
		return s === 1 && held(plan, e);
	};
	/** Where a side's run starts and ends without what is alone at its ends. */
	const cut = (s: 1 | 2): readonly [number, number] => {
		const els = taken[s];
		let lo = 0;
		let hi = els.length;
		while (lo < hi && alone(s, els[lo] as Element)) lo++;
		while (hi > lo && alone(s, els[hi - 1] as Element)) hi--;
		return [lo, hi];
	};
	const cuts = { 1: cut(1), 2: cut(2) } as const;
	const run: Tri<Element[]> = [taken[0], taken[1].slice(...cuts[1]), taken[2].slice(...cuts[2])];
	if (
		([1, 2] as const).some((s) => run[s].some((e) => alone(s, e))) ||
		SIDES.some((s) => holesIn(given[s], run[s], plan, s, back))
	) {
		plan.failed = true;
	}
	const ends = (which: 0 | 1): Array<readonly [SideIx, Element]> =>
		([1, 2] as const).flatMap((s) =>
			(which === 0 ? taken[s].slice(0, cuts[s][0]) : taken[s].slice(cuts[s][1])).map(
				(e) => [s, e] as const,
			),
		);
	// What is taken off the end and declares something goes before the run: Take theirs of a run
	// that uses it would otherwise hold the use before the declaration (review round 5, alloc).
	const tail = ends(1);
	const ahead = tail.filter(([s, e]) => declaresAhead(cx, s, e));
	for (const [s, e] of [...ends(0), ...ahead]) emitOne(cx, s, e, t.pos, parent, plan);
	const start = (s: 1 | 2): number => {
		const [lo, hi] = cuts[s];
		const last = taken[s][lo - 1];
		return run[s][0]?.from ?? taken[s][hi]?.from ?? (last ? last.to : t.pos[s]);
	};
	return {
		run,
		pos: [t.pos[0], start(1), start(2)],
		gaps: t.gaps,
		post: [...tail.filter((x) => !ahead.includes(x)), ...t.post],
	};
}

/** Emits what follows a run (`Trimmed.post`): a held statement as its conflict. */
export function emitPost(cx: Cx, t: Trimmed, parent: Parent, plan: BlockPlan | undefined): void {
	for (const [s, e] of t.post) {
		if (plan) emitOne(cx, s, e, t.pos, parent, plan);
		else emit(cx, s, whole(e));
	}
}
