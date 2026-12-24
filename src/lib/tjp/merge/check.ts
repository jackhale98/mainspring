// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Whether two sides' changes to one block are independent (the structural rule; types.ts G1, G2).
 * A task, resource, project or supplement body, or the file's top level, that both sides changed
 * statements of (blocks.ts) is merged statement by statement (refine.ts) and is clean only if
 * every pair of changes is provably independent under the keyword table (keywords.ts). The check
 * reads each side's statements of the block (one or more bodies: a declaration with its
 * supplements in the file, supplements.ts) by their value slot (a single-valued keyword, without
 * scenario prefix; a repeatable keyword with it; a declaration by its kind and id: a nested block,
 * `macro m`, `include "x.tji"`, `account a`) and compares them with the base's: what a side added
 * and what it removed (a changed statement is both).
 *
 * These are the only rules for combining two sides' statements: `independent` applies them to
 * two statements added at one place (keyed.ts), so no other path has its own notion of what may
 * be said twice.
 *
 * - **Single-valued** (`priority`, `start`, a sizing criterion, `timezone`, any keyword the table
 *   does not know): both sides changed the slot, to different results, is a clash.
 * - **Repeatable** (`allocate`, `flags`, `booking` …): changes clash only when their items meet:
 *   `depends`/`precedes` by target (`a` and `!a` are one), `workinghours` by weekday (each
 *   statement replaces the hours of its days), `booking` by person and time (bookings.ts), anything
 *   else by its text. `charge` and `chargeset` always meet: two fixed costs would both count, where each
 *   side set the one, and two accounts of one kind are an error (ADR-0030).
 * - **`purge X`** changed on one side clashes with any change to `X` on the other, and a changed account
 *   (`chargeset`, or its `purge`) with a changed `charge`: the account decides what the amount is.
 * - **Declarations** (nested blocks, macros, includes, accounts, shifts, reports …) are merged
 *   in turn; both sides adding one with the same key is a clash.
 * - A statement-level macro call changed on either side, or an error node, cannot be keyed or
 *   read: the whole block is one conflict.
 * - Identical additions are kept once, the copy with the comments of both (comments.ts); when each has a
 *   comment the other lacks, they clash.
 *
 * A clash between one statement each side added becomes a conflict at ours' statement, theirs'
 * statement taken out (the plan); any other clash makes the whole block one conflict.
 */
import type { SyntaxNode } from '@lezer/common';
import { SIDES, type SideIx, type Tri } from './emit';
import { bookingsMeet } from './bookings';
import { fuller } from './comments';
import { attrName, blockKind, statementKey } from './hints';
import { keywordOf, repeatable } from './keywords';

/** A statement by side and start: `1:120`. */
export const at = (s: SideIx, n: { readonly from: number }): string => `${s}:${n.from}`;

export interface Hold {
	/** Theirs' statement the conflict offers. */
	readonly theirs: SyntaxNode;
	readonly attr: string;
	/** Two blocks with one key (`block` `added-twice`), else an `attribute` conflict. */
	readonly block: boolean;
	/** The two differ in their comments alone, so the conflict holds those too. */
	readonly comments: boolean;
}

/** How a block both sides changed merges (module comment). */
export interface BlockPlan {
	/** Ours' statements (by `at`) that become a conflict with theirs'. */
	readonly holds: ReadonlyMap<string, Hold>;
	/** Statements (by `at`) left out of the merge: theirs' side of a hold, a duplicate. */
	readonly drops: ReadonlySet<string>;
	/** Each duplicate left out (by `at`) to the identical copy the merge keeps (by `at`). */
	readonly twins: ReadonlyMap<string, string>;
	/** Holds emitted so far (refine.ts checks all were). */
	readonly done: Set<string>;
	/** Set when the merge could not follow the plan (a run that is not clean). */
	failed: boolean;
}

const SIZING = new Set(['effort', 'duration', 'length', 'milestone']);
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Whether a statement declares something by kind and id (module comment). */
function declares(st: SyntaxNode, text: string): boolean {
	return !!blockKind(st) || statementKey(st, text) !== attrName(st, text);
}

/** The slot a statement is compared in (module comment); null when it cannot be keyed. */
function slotOf(st: SyntaxNode, text: string): string | null {
	const key = statementKey(st, text);
	if (key === null) return null;
	const kw = keywordOf(st, text);
	if (declares(st, text) && !repeatable(kw)) return key;
	const name = attrName(st, text);
	if (repeatable(kw)) return name;
	return SIZING.has(kw) ? `${name.slice(0, -kw.length)}sizing` : name;
}

/** The slot `purge X` empties. */
function purged(st: SyntaxNode, text: string): string {
	const target = text.slice(st.from, st.to).split(/\s+/)[1] ?? '';
	return SIZING.has(target) ? 'sizing' : target;
}

/** Whether slot `x` names the same value as `y` without or with a scenario prefix. */
const prefixed = (x: string, y: string): boolean =>
	!x.includes(':') && y.includes(':') && y.slice(y.indexOf(':') + 1) === x;

/** Whether a statement has an error node outside nested bodies. */
function broken(st: SyntaxNode): boolean {
	let bad = false;
	st.toTree().iterate({
		enter: (n) => {
			if (n.type.isError) bad = true;
			return bad ? false : n.name === 'Body' ? false : undefined;
		},
	});
	return bad;
}

/**
 * Whether two statements, one added by each side to one block (different texts), can both stay:
 * the rules of `checkBlock` for one addition each (module comment).
 */
export function independent(x: SyntaxNode, tx: string, y: SyntaxNode, ty: string): boolean {
	const sx = slotOf(x, tx);
	const sy = slotOf(y, ty);
	if (sx === null || sy === null || broken(x) || broken(y)) return false;
	const kx = keywordOf(x, tx);
	const ky = keywordOf(y, ty);
	const bare = (slot: string): string => slot.slice(slot.indexOf(':') + 1);
	if (kx === 'purge' && [sy, bare(sy)].includes(purged(x, tx))) return false;
	if (ky === 'purge' && [sx, bare(sx)].includes(purged(y, ty))) return false;
	if (sx !== sy) {
		const single = (st: SyntaxNode, text: string, kw: string): boolean =>
			!declares(st, text) && !repeatable(kw);
		return !(single(x, tx, kx) && single(y, ty, ky) && (prefixed(sx, sy) || prefixed(sy, sx)));
	}
	if (declares(x, tx) && !repeatable(kx)) return false;
	if (!repeatable(kx)) return false;
	return !same(x, tx, y, ty);
}

/**
 * An item that meets every other one: a repeatable statement whose items cannot be read (a macro
 * call in it, a `workinghours` day written in a form this module does not know). Two sides' such
 * statements in one slot are never proved independent (G2).
 */
const ANY = '\u0000any';

/** Whether two statements' items meet: one in common, or either cannot be read. */
function meet(ix: readonly string[], iy: readonly string[]): boolean {
	return ix.includes(ANY) || iy.includes(ANY) || iy.some((k) => ix.includes(k));
}

/** Whether two repeatable statements of one slot say something about the same item. */
const same = (x: SyntaxNode, tx: string, y: SyntaxNode, ty: string): boolean =>
	keywordOf(x, tx) === 'booking'
		? bookingsMeet(x, tx, y, ty)
		: meet(itemsOf(x, tx), itemsOf(y, ty));

/** The weekdays a `workinghours` statement sets, or null when its day list cannot be read. */
export function weekdaysOf(rest: string): string[] | null {
	// The day list ends where the hours start (a time, or `off`); days are words, `a - b` or `a-b`
	// a range (TaskJuggler reads both), a comma or a space the separator.
	const words: string[] = [];
	for (const w of rest.trim().split(/[\s,]+/)) {
		if (w === '') continue;
		if (/^\d/.test(w) || w.toLowerCase() === 'off') break;
		for (const part of w.split(/(-)/)) if (part !== '') words.push(part.toLowerCase());
	}
	const days = new Set<string>();
	for (let i = 0; i < words.length; i++) {
		const d = DAYS.indexOf(words[i] as string);
		if (d < 0) return null;
		if (words[i + 1] === '-') {
			const e = DAYS.indexOf(words[i + 2] ?? '');
			if (e < 0) return null;
			for (let k = d; k !== (e + 1) % 7; k = (k + 1) % 7) days.add(DAYS[k] as string);
			i += 2;
		} else days.add(DAYS[d] as string);
	}
	return days.size > 0 ? [...days] : null;
}

/** The items a repeatable statement adds (module comment). */
function itemsOf(st: SyntaxNode, text: string): string[] {
	const kw = keywordOf(st, text);
	const body = text.slice(st.from, st.to);
	// A macro call can stand for any item (`depends ${X}`, `workinghours ${D} …`).
	if (body.includes('${') || /^charge(set)?$/.test(kw)) return [ANY];
	if (kw === 'depends' || kw === 'precedes') {
		const out: string[] = [];
		for (let c = st.firstChild; c; c = c.nextSibling) {
			if (c.name !== 'DepItem') continue;
			const ref = c.getChild('TaskRef');
			if (ref) out.push(text.slice(ref.from, ref.to).replace(/^!+/, ''));
		}
		return out.length > 0 ? out : [body];
	}
	if (kw === 'workinghours') return weekdaysOf(body.slice(kw.length)) ?? [ANY];
	return [body.trim()];
}

interface Side {
	readonly text: string;
	readonly bySlot: Map<string, SyntaxNode[]>;
	readonly unkeyed: SyntaxNode[];
}

function sideOf(bodies: readonly SyntaxNode[], text: string): Side {
	const bySlot = new Map<string, SyntaxNode[]>();
	const unkeyed: SyntaxNode[] = [];
	for (const body of bodies)
		for (let c = body.firstChild; c; c = c.nextSibling) {
			if (!c.name.endsWith('Statement')) continue;
			const slot = slotOf(c, text);
			if (slot === null) {
				unkeyed.push(c);
				continue;
			}
			const list = bySlot.get(slot);
			if (list) list.push(c);
			else bySlot.set(slot, [c]);
		}
	return { text, bySlot, unkeyed };
}

const said = (side: Side, n: SyntaxNode): string => side.text.slice(n.from, n.to).trim();

/** What a side added and removed against the base, by text (multisets). */
function delta(
	base: Side,
	x: Side,
	list: (s: Side) => readonly SyntaxNode[],
): { added: SyntaxNode[]; removed: SyntaxNode[] } {
	const left = list(base).map((n) => said(base, n));
	const added: SyntaxNode[] = [];
	for (const n of list(x)) {
		const i = left.indexOf(said(x, n));
		if (i >= 0) left.splice(i, 1);
		else added.push(n);
	}
	const kept = list(x).map((n) => said(x, n));
	const removed: SyntaxNode[] = [];
	for (const n of list(base)) {
		const i = kept.indexOf(said(base, n));
		if (i >= 0) kept.splice(i, 1);
		else removed.push(n);
	}
	return { added, removed };
}

/** The texts of a block's statements (and stray nodes) that hold an error node, sorted. */
function errorsIn(bodies: readonly SyntaxNode[], text: string): string[] {
	const out: string[] = [];
	for (const body of bodies) {
		for (let c = body.firstChild; c; c = c.nextSibling) {
			if (c.type.isError || (c.name !== 'Body' && broken(c)))
				out.push(text.slice(c.from, c.to).trim());
		}
	}
	return out.sort();
}

/**
 * The plan for a block both sides changed, or 'whole' when it is one conflict (module comment).
 * `bodies` are each side's bodies of the block (a `Body`, or the file's top node), none for a
 * declaration without one.
 */
export function checkBlock(
	texts: Tri<string>,
	bodies: Tri<readonly SyntaxNode[]>,
): BlockPlan | 'whole' {
	// Text with an error node cannot be keyed: the block is one conflict, unless that text is the
	// same on all three sides (neither side changed it).
	const errors = SIDES.map((s) => errorsIn(bodies[s], texts[s]).join('\u0000'));
	if (errors.some((e) => e !== errors[0])) return 'whole';
	const sides = SIDES.map((s) => sideOf(bodies[s], texts[s])) as unknown as Tri<Side>;
	const [o, a, b] = sides;
	const unkeyedA = delta(o, a, (s) => s.unkeyed);
	const unkeyedB = delta(o, b, (s) => s.unkeyed);
	if ([unkeyedA, unkeyedB].some((d) => d.added.length + d.removed.length > 0)) return 'whole';
	const holds = new Map<string, Hold>();
	const drops = new Set<string>();
	const twins = new Map<string, string>();
	const slots = new Set([...o.bySlot.keys(), ...a.bySlot.keys(), ...b.bySlot.keys()]);
	const changed = new Map<string, Tri<{ added: SyntaxNode[]; removed: SyntaxNode[] }>>();
	for (const slot of slots) {
		const list = (s: Side): SyntaxNode[] => s.bySlot.get(slot) ?? [];
		const da = delta(o, a, list);
		const db = delta(o, b, list);
		changed.set(slot, [{ added: [], removed: [] }, da, db]);
	}
	const touched = (slot: string, s: 1 | 2): boolean => {
		const d = changed.get(slot)?.[s];
		return !!d && d.added.length + d.removed.length > 0;
	};
	const hold = (x: SyntaxNode, y: SyntaxNode, block: boolean, comments: boolean): void => {
		holds.set(at(1, x), { theirs: y, attr: block ? '' : attrName(x, a.text), block, comments });
		drops.add(at(2, y));
	};
	/** Keeps one of two identical additions (module comment). */
	const collapse = (x: SyntaxNode, y: SyntaxNode): void => {
		const full = fuller(x, a.text, y, b.text);
		if (full === null) return hold(x, y, !!blockKind(x), true);
		const [gone, kept] = full === 2 ? [at(1, x), at(2, y)] : [at(2, y), at(1, x)];
		drops.add(gone);
		twins.set(gone, kept);
	};
	/** A clash: one addition each side, held at ours; else the whole block. */
	const clash = (slot: string, block: boolean): boolean => {
		const d = changed.get(slot) as Tri<{ added: SyntaxNode[]; removed: SyntaxNode[] }>;
		const [, da, db] = d;
		if (da.removed.length > 0 || db.removed.length > 0) return false;
		if (da.added.length !== 1 || db.added.length !== 1) return false;
		hold(da.added[0] as SyntaxNode, db.added[0] as SyntaxNode, block, false);
		return true;
	};
	for (const slot of slots) {
		if (!touched(slot, 1) || !touched(slot, 2)) continue;
		const [, da, db] = changed.get(slot) as Tri<{ added: SyntaxNode[]; removed: SyntaxNode[] }>;
		// Both sides changed (or one removed) the same one base statement: the statement merge
		// aligns the two and makes it an `attribute` conflict (or a nested block's merge).
		const [ra, rb] = [da.removed[0], db.removed[0]];
		if (
			da.removed.length === 1 &&
			db.removed.length === 1 &&
			ra &&
			rb &&
			said(o, ra) === said(o, rb) &&
			da.added.length <= 1 &&
			db.added.length <= 1
		) {
			continue;
		}
		const any = (da.added[0] ?? da.removed[0] ?? db.added[0] ?? db.removed[0]) as SyntaxNode;
		const sample = da.added[0] ? a : da.removed[0] ? o : db.added[0] ? b : o;
		if (declares(any, sample.text) && !repeatable(keywordOf(any, sample.text))) {
			// Declarations merge in turn; only one added on both sides with one key clashes.
			if (da.removed.length > 0 || db.removed.length > 0) continue;
			const [x, y] = [da.added[0], db.added[0]];
			if (da.added.length === 1 && db.added.length === 1 && x && y) {
				if (said(a, x) === said(b, y)) collapse(x, y);
				else clash(slot, !!blockKind(x));
				continue;
			}
			return 'whole';
		}
		const kw = keywordOf(any, sample.text);
		if (repeatable(kw)) {
			for (const x of [...da.added, ...da.removed]) {
				const sx = da.added.includes(x) ? a : o;
				for (const y of [...db.added, ...db.removed]) {
					const sy = db.added.includes(y) ? b : o;
					if (!same(x, sx.text, y, sy.text)) continue;
					if (da.added.includes(x) && db.added.includes(y) && said(a, x) === said(b, y)) {
						collapse(x, y);
						continue;
					}
					if (!clash(slot, false)) return 'whole';
				}
			}
			continue;
		}
		// Single-valued: the same result on both sides is no clash (one copy kept).
		const result = (s: Side): string[] => (s.bySlot.get(slot) ?? []).map((n) => said(s, n)).sort();
		if (JSON.stringify(result(a)) === JSON.stringify(result(b))) {
			for (const x of da.added) {
				const y = db.added.find((n) => said(b, n) === said(a, x));
				if (y) collapse(x, y);
			}
			continue;
		}
		if (!clash(slot, false)) return 'whole';
	}
	// A single-valued keyword newly said without a scenario prefix on one side and with one on
	// the other: the unprefixed statement sets every scenario, so the two clash (review H1 edge).
	// Repeatable slots keep their prefix and never meet here.
	const grew = (slot: string, s: 1 | 2): boolean => {
		const d = changed.get(slot)?.[s];
		return !!d && d.added.length > d.removed.length;
	};
	for (const x of slots) {
		if (x.includes(':') || repeatable(x)) continue;
		for (const y of slots) {
			if (!prefixed(x, y)) continue;
			if ((grew(x, 1) && grew(y, 2)) || (grew(y, 1) && grew(x, 2))) return 'whole';
		}
	}
	// The account of a block and its charge (module comment).
	const changes = (s: 1 | 2, kw: string): boolean =>
		[...slots].some((slot) => slot.slice(slot.indexOf(':') + 1) === kw && touched(slot, s));
	const alike = (['charge', 'chargeset'] as const).every((kw) => {
		const [x, y] = [a, b].map((s) => (s.bySlot.get(kw) ?? []).map((n) => said(s, n)).join('\n'));
		return x === y;
	});
	if (
		!alike &&
		((changes(1, 'chargeset') && changes(2, 'charge')) ||
			(changes(2, 'chargeset') && changes(1, 'charge')))
	)
		return 'whole';
	// `purge X` changed on one side clashes with any change to X on the other.
	for (const [s, other] of [
		[1, 2],
		[2, 1],
	] as const) {
		const side = sides[s];
		for (const n of [
			...(changed.get('purge')?.[s].added ?? []),
			...(changed.get('purge')?.[s].removed ?? []),
		]) {
			const target = purged(n, side.text);
			for (const slot of slots) {
				if (target && (slot === target || slot.endsWith(`:${target}`)) && touched(slot, other)) {
					return 'whole';
				}
			}
		}
	}
	return { holds, drops, twins, done: new Set(), failed: false };
}
