// SPDX-License-Identifier: GPL-2.0-or-later
// The resolution check for the merge tests (T6 reviews of the swap fixes): taking ours everywhere
// and taking theirs everywhere (or the clean merge) must each
// - keep every statement both sides hold (as often as the side with fewer copies);
// - hold no statement more often, in its block, than a side does (a doubling);
// - say no single-valued attribute twice in one block where neither side does (types.ts G1:
//   TaskJuggler keeps the later value, at most with an `attr_overwrite` warning), whatever the
//   two values are;
// - parse with no more syntax issues than the two sides have together (a token glued to a line
//   only one side holds);
// - start on a line of its own each statement both sides start one with (no line joined to the
//   one before it where a side's file ends without a line break);
// - declare each resource where one side declares it, as that side wrote it: a resource one
//   side added at the top level and the other inside another resource is one resource (its id is
//   global), and a choice that moves the other side's declaration to ours' place changes what
//   `allocate` of the enclosing resource covers.
// Symmetry alone did not catch an addition both sides made that a conflict offered on one side
// only, so "take theirs" lost what theirs wrote.
import type { SyntaxNode } from '@lezer/common';
import { parseTjp, syntaxIssues, textOf } from '../document';
import { statementsIn } from '../tree';
import { attrName, blockKind, statementKey } from './hints';
import { keywordOf, repeatable, slotOf } from './keywords';
import { contextOf, filesOf, resolveEach } from './testing';
import { mergeWorkspace } from '../../sync/merge';
import type { WorkspaceMerge } from './types';

export type Texts = Readonly<Record<string, string>>;

/** A statement's text without spacing or a trailing comment. */
const said = (text: string, st: { from: number; to: number }): string =>
	text
		.slice(st.from, st.to)
		.replace(/\s+/g, ' ')
		.replace(/\s*(#|\/\/).*$/, '')
		.trim();

/**
 * What a side's (or a resolution's) files hold.
 * - `full`: each statement and block by its path of blocks (`file/task:a/task:b|priority 3`).
 * - `own`: the same by its owning block only (`task:b|priority 3`). A statement counts as lost
 *   only when both say so: a side whose block nests under another (a misindented `}` in a
 *   generated plan) gives other paths for the same statements, which is not the merge's.
 * - `slots`: single-valued attributes by block path and value slot (keywords.ts `slotOf`).
 * - `places`: each resource declaration by its block path and its head (`resource joe "Joe"`).
 * - `paths`: the block paths each resource id is declared in.
 */
export interface Counts {
	readonly full: Map<string, number>;
	readonly own: Map<string, number>;
	/** Each full key's key by owning block. */
	readonly owner: Map<string, string>;
	readonly slots: Map<string, number>;
	readonly places: Set<string>;
	readonly paths: Map<string, Set<string>>;
	/**
	 * Full keys of statements set apart from the token before them (spacing, a `{`, or the file's
	 * start before them), not glued to it (`}task z`).
	 */
	readonly starts: Set<string>;
	/** Syntax issues (document.ts `syntaxIssues`) over all files. */
	readonly issues: number;
}

export function counts(entry: string, files: Texts): Counts {
	const tops = contextOf(entry, files).includes.tops;
	const full = new Map<string, number>();
	const own = new Map<string, number>();
	const owner = new Map<string, string>();
	const slots = new Map<string, number>();
	const places = new Set<string>();
	const paths = new Map<string, Set<string>>();
	const starts = new Set<string>();
	let issues = 0;
	const add = (m: Map<string, number>, k: string): void => {
		m.set(k, (m.get(k) ?? 0) + 1);
	};
	for (const [f, t] of Object.entries(files)) {
		let at = 0;
		const both = (k: string, o: string): void => {
			add(full, k);
			add(own, o);
			owner.set(k, o);
			if (at === 0 || /[\s{]/.test(t[at - 1] ?? '')) starts.add(k);
		};
		const walk = (node: SyntaxNode, path: string, by: string): void => {
			for (const st of statementsIn(node)) {
				const body = st.getChild('Body');
				const kind = blockKind(st);
				const seg = `${kind}:${statementKey(st, t) ?? '?'}`;
				at = st.from;
				if (kind === 'resource') {
					places.add(`${path}|${said(t, { from: st.from, to: body ? body.from : st.to })}`);
					paths.set(seg, (paths.get(seg) ?? new Set()).add(path));
				}
				if (kind && body) both(`${path}/${seg}`, `${by}/${seg}`);
				else both(`${path}|${said(t, st)}`, `${by}|${said(t, st)}`);
				const key = statementKey(st, t);
				if (!kind && key !== null && key === attrName(st, t) && !repeatable(keywordOf(st, t))) {
					add(slots, `${path}|${slotOf(st, t) ?? key}`);
				}
				if (kind && body) walk(body, `${path}/${seg}`, seg);
			}
		};
		const tree = parseTjp(t, { top: tops.get(f) ?? 'global' });
		issues += syntaxIssues(tree, textOf(t)).length;
		walk(tree.topNode, f, f);
	}
	return { full, own, owner, slots, places, paths, starts, issues };
}

export function mergeOf(entry: string, base: Texts, ours: Texts, theirs: Texts): WorkspaceMerge {
	return mergeWorkspace(filesOf(base), filesOf(ours), filesOf(theirs), contextOf(entry, ours));
}

/** What each resolution of a merge loses, doubles or misplaces (module comment); empty when none. */
export function resolutionProblems(
	entry: string,
	base: Texts,
	ours: Texts,
	theirs: Texts,
	m: WorkspaceMerge,
): string[] {
	const [co, ca, cb] = [counts(entry, base), counts(entry, ours), counts(entry, theirs)];
	const outs: Array<[string, Texts]> =
		m.conflicts.length === 0
			? [['clean', Object.fromEntries(m.files)]]
			: (['ours', 'theirs'] as const).map((take) => [
					`take ${take}`,
					Object.fromEntries(resolveEach(m, take)),
				]);
	const out: string[] = [];
	const same = (x: ReadonlySet<string>, y: ReadonlySet<string>): boolean =>
		x.size === y.size && [...x].every((v) => y.has(v));
	const more = (a: Map<string, number>, b: Map<string, number>, k: string): number =>
		Math.max(a.get(k) ?? 0, b.get(k) ?? 0);
	const all = outs.map(([, files]) => counts(entry, files));
	// A resource each side declares once, in different blocks, that every resolution declares
	// twice: the person has no pick that avoids `resource_exists` (review round 6, twoRes). Where
	// some pick keeps one copy, keeping both elsewhere is G3's (below).
	const once = (c: Counts, id: string): boolean => (c.paths.get(id)?.size ?? 0) === 1;
	for (const id of new Set(all.flatMap((c) => [...c.paths.keys()]))) {
		if (once(ca, id) && once(cb, id) && all.every((c) => (c.paths.get(id)?.size ?? 0) > 1)) {
			out.push(`every resolution declares ${id} twice`);
		}
	}
	for (const [n, [label]] of outs.entries()) {
		const cr = all[n] as Counts;
		// A line or a token glued to another that only one side holds (`flags a, ftask z`) is
		// found by the parser: no resolution has syntax issues beyond the two sides' (round 6).
		if (cr.issues > ca.issues + cb.issues) {
			out.push(`${label}: ${cr.issues} syntax issues, the sides ${ca.issues} and ${cb.issues}`);
		}
		const lostIn = (by: 'full' | 'own'): Set<string> => {
			const [a, b, r] = [ca[by], cb[by], cr[by]];
			return new Set(
				[...a].filter(([k, n]) => (r.get(k) ?? 0) < Math.min(n, b.get(k) ?? 0)).map(([k]) => k),
			);
		};
		const ownLost = lostIn('own');
		const by = (k: string): string => ca.owner.get(k) ?? cb.owner.get(k) ?? cr.owner.get(k) ?? k;
		for (const k of lostIn('full')) if (ownLost.has(by(k))) out.push(`${label}: lost ${k}`);
		// A doubling repeats, in one block, what a side holds there: a statement neither side has
		// (a task renamed by one side holding the other's edit, two edits to one `leaves` list
		// merged) is not one.
		for (const [k, n] of cr.full) {
			const most = more(ca.full, cb.full, k);
			if (most > 0 && n > most) out.push(`${label}: doubled ${k}`);
		}
		for (const [k, n] of cr.slots) {
			if (n > 1 && n > more(ca.slots, cb.slots, k)) out.push(`${label}: said twice ${k}`);
		}
		// A statement glued to the token before it (a line joined to the one before it where a
		// side's file ends without a line break, review round 6): what every side that holds it
		// sets apart is set apart in the resolution.
		const own = (c: Counts, k: string): boolean => !c.full.has(k) || c.starts.has(k);
		for (const k of cr.full.keys()) {
			const held = ca.full.has(k) || cb.full.has(k);
			if (held && own(ca, k) && own(cb, k) && !cr.starts.has(k)) {
				out.push(`${label}: joined ${k}`);
			}
		}
		for (const p of cr.places) {
			if (!ca.places.has(p) && !cb.places.has(p)) out.push(`${label}: misplaced ${p}`);
		}
		// A resource the two sides declare in different blocks, neither where the base has it:
		// taking a side keeps it where that side has it (the same head at the other side's place is
		// still the wrong block). One side's move alone is a clean change, whatever is taken.
		const pick = label === 'take ours' ? ca : label === 'take theirs' ? cb : null;
		for (const [id, at] of pick ? cr.paths : []) {
			const [pa, pb] = [ca.paths.get(id), cb.paths.get(id)];
			const want = pick?.paths.get(id);
			const po = co.paths.get(id);
			if (!pa || !pb || !want || same(pa, pb) || (po && (same(po, pa) || same(po, pb)))) continue;
			// Both sides' copies kept (one inside another conflict's region, which the duplicate
			// pass leaves alone) while another pick keeps one: the engine refuses the plan with
			// `resource_exists`, which the sync controller turns into "needs review" (types.ts G3).
			// Loud, not silent; with no such pick it is reported above.
			if (same(at, new Set([...pa, ...pb]))) continue;
			if (!same(at, want))
				out.push(`${label}: ${id} in ${[...at].join(', ')}, not ${[...want].join(', ')}`);
		}
	}
	return out;
}
