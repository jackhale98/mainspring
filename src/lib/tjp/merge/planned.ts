// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A block's plan inside the keyed merge (keyed.ts; check.ts): the statements the plan leaves out
 * are taken out of the sequences, and a run that merges cleanly is emitted element by element,
 * each statement the plan holds as its conflict (`attribute`, or `block` `added-twice`), marked
 * done. statement.ts keeps the result only when every hold is done and the plan did not fail.
 * A run is judged as if what the plan left out were still in it (`standIn`), so that which side
 * is ours does not change whether it merges cleanly (merge.property.test.ts, swapping).
 */
import type { SyntaxNode } from '@lezer/common';
import { at, independent, type BlockPlan } from './check';
import type { Element } from './elements';
import { blockKind } from './hints';
import { emit, SIDES, textOf, type Cx, type Parent, type SideIx, type Tri } from './emit';
import type { Seq } from './keyed';
import type { IxRange } from './lines';
import type { Rng } from './out';

const whole = (e: Element): Rng => ({ from: e.from, to: e.to });

/** The plan's statement of an element, when the element is that one statement. */
function only(e: Element | undefined): SyntaxNode | null {
	return e && e.kind === 'stmt' && e.stmts.length === 1 ? (e.stmts[0] as SyntaxNode) : null;
}

/** An element's statement by side and start (check.ts `at`), '' when it is not one statement. */
const key = (s: SideIx, e: Element): string => {
	const st = only(e);
	return st ? at(s, st) : '';
};

export const held = (plan: BlockPlan, e: Element | undefined): boolean => {
	const st = only(e);
	return !!st && plan.holds.has(at(1, st));
};

/** Whether a statement the plan leaves out (not one of `except`) lies within a run. */
export function holesIn(
	seq: Seq,
	run: readonly Element[],
	plan: BlockPlan,
	s: SideIx,
	except: ReadonlySet<Element> = new Set(),
): boolean {
	const first = run[0];
	const last = run[run.length - 1];
	if (!first || !last) return false;
	return seq.els.some((e) => {
		const st = only(e);
		return (
			!!st && !except.has(e) && plan.drops.has(at(s, st)) && e.from >= first.from && e.to <= last.to
		);
	});
}

/**
 * The run a plan does not shape, to merge as usual (keyed.ts `runMerge`); marks the plan failed
 * when the run holds a statement the plan holds or leaves out. Where the base has the run, each
 * side's run takes back the copies of identical additions the plan left out of its gap whose kept
 * copy is in the other side's run (when they sit among the run's elements): a conflict over the
 * run then offers each side as it wrote it, with its own copy, so either choice keeps one copy
 * and the region does not depend on which copy the plan kept (seed 1525194756). `twinEnds`
 * already took such copies off the run's ends, outside the conflict; inside the run they cannot
 * leave it without splitting the region.
 */
export function asUsual(given: Tri<Seq>, t: Trimmed, plan: BlockPlan): Tri<Element[]> {
	const back = new Set<Element>();
	const run = SIDES.map((s) => {
		if (s === 0 || t.run[0].length === 0) return t.run[s];
		const other: SideIx = s === 1 ? 2 : 1;
		const kept = new Set(t.run[other].map((e) => key(other, e)));
		const twin = (e: Element): boolean => kept.has(plan.twins.get(key(s, e)) ?? '');
		const gap = t.gaps[s];
		const ins = gap.map((e) => t.run[s].includes(e) || twin(e));
		const lo = ins.indexOf(true);
		const hi = ins.lastIndexOf(true);
		if (lo < 0 || ins.slice(lo, hi + 1).includes(false)) return t.run[s];
		const out = gap.slice(lo, hi + 1);
		for (const e of out) if (!t.run[s].includes(e)) back.add(e);
		return out;
	}) as unknown as Tri<Element[]>;
	if (
		run[1].some((e) => held(plan, e)) ||
		SIDES.some((s) => holesIn(given[s], run[s], plan, s, back))
	) {
		plan.failed = true;
	}
	return run;
}

/**
 * The sequences without the statements the plan leaves out. A planned statement that shares its
 * lines with others cannot be left out or held alone: the plan fails (one conflict instead).
 */
export function planned(seqs: Tri<Seq>, plan: BlockPlan): Tri<Seq> {
	const keys = new Set([...plan.drops, ...plan.holds.keys()]);
	const found = new Set<string>();
	const out = SIDES.map((s) => {
		const els = seqs[s].els.filter((e) => {
			for (const st of e.stmts) {
				const k = at(s, st);
				if (!keys.has(k)) continue;
				found.add(k);
				if (e.stmts.length !== 1) plan.failed = true;
			}
			const st = only(e);
			return !(st && plan.drops.has(at(s, st)));
		});
		return { ...seqs[s], els };
	}) as unknown as Tri<Seq>;
	if ([...keys].some((k) => !found.has(k))) plan.failed = true;
	return out;
}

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
 * The side whose run, apart from statements that stand in for one the plan left out of the other
 * side, is the base's: there that side changed nothing the other did not, and the other side's
 * run is taken with each stand-in at its partner's place when the partner is in the run's gap.
 * A stand-in is one of ours' holds (its theirs' statement left out) or the copy kept of an
 * identical addition (its twin left out), wherever the partner is. With the stand-ins left in,
 * the token diff saw both sides change the run, while the swapped merge (the other copy kept, or
 * theirs' statement held) saw one: the same edits gave a finer conflict, or none, one way round
 * only (seeds 1862099294, 1724370402, 1387402344, 1920630968).
 */
function standIn(
	cx: Cx,
	mid: Tri<Element[]>,
	plan: BlockPlan,
	base: string,
): { yields: 1 | 2; stands: Map<string, Element> } | null {
	const kept = new Map([...plan.twins].map(([gone, k]) => [k, gone]));
	for (const yields of [1, 2] as const) {
		const stands = new Map<string, Element>();
		const rest = mid[yields].filter((e) => {
			const st = only(e);
			if (!st) return true;
			const k = at(yields, st);
			const hold = yields === 1 ? plan.holds.get(k) : undefined;
			const twin = kept.get(k);
			if (hold) stands.set(at(2, hold.theirs), e);
			else if (twin !== undefined) stands.set(twin, e);
			else return true;
			return false;
		});
		const said = rest.map((e) => textOf(cx, yields, whole(e))).join('');
		if (stands.size > 0 && said === base) return { yields, stands };
	}
	return null;
}

/** Emits one element of a run, a statement the plan holds as its conflict. */
function emitOne(
	cx: Cx,
	s: SideIx,
	e: Element,
	pos: Tri<number>,
	parent: Parent,
	plan: BlockPlan,
): void {
	const st = only(e);
	const hold = s === 1 && st ? plan.holds.get(at(1, st)) : undefined;
	if (!st || !hold) {
		emit(cx, s, whole(e));
		return;
	}
	const theirs = cx.sides[2].text;
	if (hold.block) {
		// The two blocks' own lines (each side's comments above stay outside the region).
		emit(cx, 1, { from: e.from, to: e.lead });
		const mine = { from: e.lead, to: e.to };
		const at0 = emit(cx, 1, mine);
		const y = hold.theirs;
		const ls = theirs.lastIndexOf('\n', y.from - 1) + 1;
		const nl = theirs.indexOf('\n', y.to);
		cx.out.conflict({
			subject: {
				kind: 'block',
				owner: cx.naming.owner(st, cx.sides[1].text),
				change: 'added-twice',
			},
			base: null,
			ours: textOf(cx, 1, mine),
			theirs: theirs.slice(ls, nl < 0 ? theirs.length : nl + 1),
			at: at0,
			atOurs: mine,
			atBase: { from: pos[0], to: pos[0] },
			both: false,
		});
	} else {
		emit(cx, 1, { from: e.from, to: st.from });
		const at0 = emit(cx, 1, st);
		cx.out.conflict({
			subject: { kind: 'attribute', owner: parent.owner, attr: hold.attr },
			base: null,
			ours: textOf(cx, 1, st),
			theirs: theirs.slice(hold.theirs.from, hold.theirs.to),
			at: at0,
			atOurs: { from: st.from, to: st.to },
			atBase: { from: pos[0], to: pos[0] },
			both: false,
		});
		emit(cx, 1, { from: st.to, to: e.to });
	}
	plan.done.add(at(1, st));
}

/**
 * Emits a run element by element when the run merges cleanly (one side changed it, or both
 * alike, or one side only by stand-ins: `standIn`), a held statement as its conflict; false when
 * it does not merge cleanly. `gaps` are the run with what the plan left out at its place.
 */
export function emitPlanned(
	cx: Cx,
	run: Tri<Element[]>,
	pos: Tri<number>,
	parent: Parent,
	plan: BlockPlan,
	gaps: Tri<Element[]>,
): boolean {
	const text = (s: SideIx, els: readonly Element[]): string =>
		els.map((e) => textOf(cx, s, whole(e))).join('');
	// Both added at one place: what they added alike at the start and the end (a body's `{`
	// line, its end) is taken once, and the rest must be one side's.
	let p = 0;
	let q = 0;
	if (run[0].length === 0) {
		const [, a, b] = run;
		const same = (i: number, j: number): boolean =>
			text(1, [a[i] as Element]) === text(2, [b[j] as Element]);
		while (p < a.length && p < b.length && same(p, p)) p++;
		while (q < a.length - p && q < b.length - p && same(a.length - 1 - q, b.length - 1 - q)) q++;
	}
	const mid = SIDES.map((s) =>
		run[s].slice(s === 0 ? 0 : p, run[s].length - (s === 0 ? 0 : q)),
	) as unknown as Tri<Element[]>;
	const t = SIDES.map((s) => text(s, mid[s])) as unknown as Tri<string>;
	// A side that only added white space there (the rest of a `{` line the other side wrote on one
	// line) gives way to the other.
	const blank = (s: 1 | 2): boolean =>
		mid[s].every((e) => e.kind !== 'stmt') && t[s].trim() === '' && t[0] === '';
	const side: SideIx | null =
		t[1] === t[2] || t[2] === t[0] || blank(2) ? 1 : t[1] === t[0] || blank(1) ? 2 : null;
	// Each side added statements of its own there (ours' may hold a conflict with one theirs' side
	// of the plan left out): both stay, ours first, when every one is a plain statement and each
	// of ours is independent of each of theirs (check.ts's rules, as keyed.ts `addedTwice` asks
	// them). Without this the run was clean only when one side's additions were all left out, so
	// the same two edits gave an attribute conflict one way round and a whole-block one the other.
	let both = false;
	let stood: ReturnType<typeof standIn> = null;
	if (side === null) {
		const [ta, tb] = [cx.sides[1].text, cx.sides[2].text];
		const plain = (e: Element): boolean => {
			const st = only(e);
			return !!st && blockKind(st) === null;
		};
		both =
			run[0].length === 0 &&
			parent.inBlock &&
			mid[1].every(plain) &&
			mid[2].every(plain) &&
			mid[1].every((x) =>
				mid[2].every((y) => independent(only(x) as SyntaxNode, ta, only(y) as SyntaxNode, tb)),
			);
		if (!both) stood = standIn(cx, mid, plan, t[0]);
		if (!both && !stood) return false;
	}
	const one = (s: SideIx, e: Element): void => emitOne(cx, s, e, pos, parent, plan);
	for (const e of run[1].slice(0, p)) emit(cx, 1, whole(e));
	if (stood) {
		// The other side's run, each stand-in at its partner's place; a stand-in whose partner is
		// elsewhere keeps its place before or after the rest of its side's run.
		const { yields, stands } = stood;
		const taken: SideIx = yields === 1 ? 2 : 1;
		const key = (e: Element): string | null => {
			const st = only(e);
			return st ? at(taken, st) : null;
		};
		const here = new Set(gaps[taken].map(key));
		const standing = new Set(stands.values());
		const firstRest = mid[yields].findIndex((e) => !standing.has(e));
		const loose = [...stands].filter(([k]) => !here.has(k)).map(([, e]) => e);
		const early = (e: Element): boolean => firstRest < 0 || mid[yields].indexOf(e) < firstRest;
		for (const e of loose.filter(early)) one(yields, e);
		const inMid = new Set(mid[taken]);
		for (const e of gaps[taken]) {
			const stand = stands.get(key(e) ?? '');
			if (stand) one(yields, stand);
			else if (inMid.has(e)) one(taken, e);
		}
		for (const e of loose.filter((e) => !early(e))) one(yields, e);
	} else {
		const first: SideIx = side ?? 1;
		for (const e of mid[first]) one(first, e);
		if (both) for (const e of mid[2]) one(2, e);
	}
	for (const e of run[1].slice(run[1].length - q)) emit(cx, 1, whole(e));
	return true;
}
