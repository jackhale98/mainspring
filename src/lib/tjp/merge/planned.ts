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
import { commentsAbove } from './comments';
import type { Element } from './elements';
import { attrName, blockKind, statementKey } from './hints';
import { emit, SIDES, textOf, type Cx, type Parent, type SideIx, type Tri } from './emit';
import type { Seq } from './keyed';
import type { Rng } from './out';

const whole = (e: Element): Rng => ({ from: e.from, to: e.to });

/** The plan's statement of an element, when the element is that one statement. */
export function only(e: Element | undefined): SyntaxNode | null {
	return e && e.kind === 'stmt' && e.stmts.length === 1 ? (e.stmts[0] as SyntaxNode) : null;
}

/**
 * Whether an element declares something other than a task (a resource, account, shift, macro,
 * flag …): statements after it may use it, so it is never moved behind them. A task keeps its
 * place (task order shows in reports).
 */
export function declaresAhead(cx: Cx, s: SideIx, e: Element): boolean {
	const st = only(e);
	if (!st) return false;
	const text = cx.sides[s].text;
	const kind = blockKind(st);
	return kind ? kind !== 'task' : statementKey(st, text) !== attrName(st, text);
}

/** An element's statement by side and start (check.ts `at`), '' when it is not one statement. */
export const key = (s: SideIx, e: Element): string => {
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

/** The lines of a statement, with the comments above it or without; no more than itself where it shares them. */
function ownLines(st: SyntaxNode, text: string, comments: boolean): Rng {
	const first = (comments && commentsAbove(st, text)[0]) || st;
	const ls = text.lastIndexOf('\n', first.from - 1) + 1;
	const nl = text.indexOf('\n', st.to);
	const le = nl < 0 ? text.length : nl + 1;
	const before = text.slice(ls, first.from);
	const alone =
		before.trim() === '' && /^\s*(#.*|\/\/.*|\/\*.*\*\/)?\s*$/.test(text.slice(st.to, le));
	if (alone) return { from: ls, to: le };
	return { from: comments ? ls + before.trimEnd().length : first.from, to: st.to };
}

/** Emits one element of a run, a statement the plan holds as its conflict. */
export function emitOne(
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
	if (hold.block || hold.comments) {
		// The two statements' own lines. Each side's comments above stay outside the region, unless they
		// are what differs.
		if (!hold.comments) emit(cx, 1, { from: e.from, to: e.lead });
		const mine = { from: hold.comments ? e.from : e.lead, to: e.to };
		const at0 = emit(cx, 1, mine);
		cx.out.conflict({
			subject: hold.block
				? {
						kind: 'block',
						owner: cx.naming.owner(st, cx.sides[1].text),
						change: 'added-twice',
					}
				: { kind: 'attribute', owner: parent.owner, attr: hold.attr },
			base: null,
			ours: textOf(cx, 1, mine),
			theirs: textOf(cx, 2, ownLines(hold.theirs, theirs, hold.comments)),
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
		// A declaration goes first: the taken side's run may use it (review round 5, alloc).
		const early = (e: Element): boolean =>
			firstRest < 0 || mid[yields].indexOf(e) < firstRest || declaresAhead(cx, yields, e);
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
