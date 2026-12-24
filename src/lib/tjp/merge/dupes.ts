// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * No silent duplicate declarations (phase-4.md 6.4 rule 3; types.ts). A task or resource both
 * sides added, or moved, to different places in different blocks (or at the top level) merges as
 * separate clean hunks, and the merged file would declare it twice, which TaskJuggler refuses. A
 * declaration path (the keys of the declaration and its enclosing ones; a resource's id alone,
 * as resource ids are global, TjpSyntaxRules.rb 4796-4810) that the merged file holds twice
 * while each side holds it once is one `block` conflict, `added-twice`, or `both-edited` when the
 * base had it (with the base's block), held at ours' copy, with theirs' copy taken out. Identical
 * new copies keep ours' alone, cleanly; an identical moved block is still a conflict (where it
 * goes). Statements said twice in one block are check.ts's (the structural rule).
 *
 * The pass runs whenever both sides added lines (`bothAdded`, which can only err towards
 * running). Declarations in different files are left to the engine, which reports a duplicate id
 * (mergeFile sees one file).
 */
import type { SyntaxNode, Tree } from '@lezer/common';
import { statementsIn } from '../tree';
import { blockKind, statementKey, type Naming } from './hints';
import { lineStarts, type Region } from './lines';
import type { Pending, Rng } from './out';
import type { Tri } from './emit';

/**
 * Whether both sides added lines: a declaration in the merge twice needs a copy from each side's
 * added lines (the merge holds each base line at most once), so without additions on both sides
 * there is none. A structural gate: it can only send more merges through the pass.
 */
export function bothAdded(regions: readonly Region[]): boolean {
	const added = (r: Region, x: 'a' | 'b'): boolean => r[x][1] > r[x][0];
	return (
		regions.some((r) => (r.kind === 'ours' || r.kind === 'conflict') && added(r, 'a')) &&
		regions.some((r) => (r.kind === 'theirs' || r.kind === 'conflict') && added(r, 'b'))
	);
}

interface Facts {
	/** Task and resource declarations by path. */
	readonly blocks: Map<string, SyntaxNode[]>;
}

/** Statements walked between two pauses of `factsOf` (types.ts rule 5). */
const WALK_STEP = 300;

const FACTS = new WeakMap<Tree, Facts>();

/** A tree's declarations by path, in steps; kept per tree. */
function* factsOf(tree: Tree, text: string): Generator<void, Facts, void> {
	const kept = FACTS.get(tree);
	if (kept) return kept;
	const blocks = new Map<string, SyntaxNode[]>();
	let walked = 0;
	function* walk(node: SyntaxNode, path: string): Generator<void, void, void> {
		for (const st of statementsIn(node)) {
			if (++walked % WALK_STEP === 0) yield;
			const kind = blockKind(st);
			if (!kind) continue;
			const key = statementKey(st, text);
			const named = kind === 'project' || kind === 'supplement' || !!st.getChild('Id');
			if (key === null || !named) continue;
			const p = kind === 'resource' ? `resource:${key}` : `${path}/${key}`;
			if (kind === 'task' || kind === 'resource') {
				const list = blocks.get(p);
				if (list) list.push(st);
				else blocks.set(p, [st]);
			}
			const body = st.getChild('Body');
			if (body) yield* walk(body, p);
		}
	}
	yield* walk(tree.topNode, '');
	const facts = { blocks };
	FACTS.set(tree, facts);
	return facts;
}

/** The statement's lines when it has them to itself, else the statement. */
export function linesOf(text: string, st: { from: number; to: number }): Rng {
	const ls = text.lastIndexOf('\n', st.from - 1) + 1;
	const nl = text.indexOf('\n', st.to);
	const le = nl < 0 ? text.length : nl + 1;
	const before = text.slice(ls, st.from).trim() === '';
	const after = /^[ \t\r]*(#[^\n]*)?\n?$/.test(text.slice(st.to, le));
	return before && after ? { from: ls, to: le } : { from: st.from, to: st.to };
}

export interface Dedupe {
	readonly naming: Naming;
	/** Base, ours, theirs, with their trees. */
	readonly texts: Tri<string>;
	readonly trees: Tri<Tree>;
	readonly lines: Tri<string[]>;
	readonly regions: readonly Region[];
}

const slice = (t: string, r: { from: number; to: number }): string => t.slice(r.from, r.to);

/** The merged text (with its tree) and conflicts without silent duplicates (module comment), in steps. */
export function* dedupeSteps(
	d: Dedupe,
	text: string,
	tree: Tree,
	conflicts: readonly Pending[],
): Generator<void, { text: string; conflicts: Pending[] }, void> {
	const facts: Facts[] = [];
	for (const i of [0, 1, 2] as const) {
		facts.push(yield* factsOf(d.trees[i], d.texts[i]));
		yield;
	}
	const [base, ours, theirs] = facts as [Facts, Facts, Facts];
	const merged = yield* factsOf(tree, text);
	yield;
	const cuts: Array<{ cut: Rng; conflict: Pending | null }> = [];
	const busy = (r: Rng): boolean =>
		conflicts.some((c) => c.at.from < r.to && r.from < c.at.to) ||
		cuts.some(
			(c) =>
				(c.cut.from < r.to && r.from < c.cut.to) ||
				(c.conflict && c.conflict.at.from < r.to && r.from < c.conflict.at.to),
		);
	/** The base offset where ours' text at `pos` came from (its line region's start). */
	const baseAt = (pos: number): Rng => {
		const so = lineStarts(d.lines[0]);
		const sa = lineStarts(d.lines[1]);
		const line = sa.findIndex((x) => x > pos) - 1;
		const reg = d.regions.find((r) => r.a[0] <= line && line < r.a[1]);
		const at0 = reg ? (so[reg.o[0]] as number) : 0;
		return { from: at0, to: at0 };
	};

	const inConflict = (r: Rng): boolean =>
		conflicts.some((c) => c.at.from < r.to && r.from < c.at.to);
	/** Blocks added in two different blocks, one copy per side (handled after the loop). */
	const pairs: Array<{
		cut: Rng;
		held: Rng;
		subject: Pending['subject'];
		base: string | null;
		at: Rng;
	}> = [];
	for (const [p, copies] of merged.blocks) {
		const o = ours.blocks.get(p);
		const t = theirs.blocks.get(p);
		if (copies.length !== 2 || o?.length !== 1 || t?.length !== 1) continue;
		const os = o[0] as SyntaxNode;
		const ol = linesOf(d.texts[1], os);
		const oursText = slice(d.texts[1], ol);
		const theirsText = slice(d.texts[2], linesOf(d.texts[2], t[0] as SyntaxNode));
		const ranges: Rng[] = copies.map((c) => linesOf(text, c));
		// Ours' copy: the one with ours' text, and when both have it (one resource added alike in
		// two blocks), the one in the block that holds ours' copy (else it depended on the order).
		const blockOf = (n: SyntaxNode, t: string): string => {
			const owner = n.parent?.parent;
			return owner ? (statementKey(owner, t) ?? '?') : '';
		};
		const mine = (i: number): boolean => slice(text, ranges[i] as Rng) === oursText;
		const keep =
			mine(0) && mine(1)
				? copies.findIndex((c) => blockOf(c, text) === blockOf(os, d.texts[1]))
				: ranges.findIndex((_, i) => mine(i));
		if (keep < 0) continue;
		const cut = ranges[1 - keep] as Rng;
		const held = ranges[keep] as Rng;
		const had = base.blocks.get(p);
		const across = copies[0]?.parent?.from !== copies[1]?.parent?.from;
		// A copy inside another conflict is that conflict's: left alone, whichever side is ours (the copy is
		// in ours' text one way round and only in a choice the other).
		if (across ? inConflict(cut) || inConflict(held) : busy(cut) || busy(held)) continue;
		if (oursText === theirsText && !had && !across) {
			cuts.push({ cut, conflict: null });
			continue;
		}
		const bl = had?.length === 1 ? linesOf(d.texts[0], had[0] as SyntaxNode) : null;
		const subject = {
			kind: 'block',
			owner: d.naming.owner(os, d.texts[1]),
			change: had ? 'both-edited' : 'added-twice',
		} as const;
		if (across) {
			pairs.push({
				cut,
				held,
				subject,
				base: bl ? slice(d.texts[0], bl) : null,
				at: bl ?? baseAt(ol.from),
			});
			continue;
		}
		cuts.push({
			cut,
			conflict: {
				subject: {
					kind: 'block',
					owner: d.naming.owner(os, d.texts[1]),
					change: had ? 'both-edited' : 'added-twice',
				},
				base: bl ? slice(d.texts[0], bl) : null,
				ours: oursText,
				theirs: theirsText,
				at: held,
				atOurs: ol,
				atBase: bl ?? baseAt(ol.from),
				both: false,
			},
		});
	}

	// Copies in different blocks (a resource one side added at the top level, the other inside
	// another resource): each choice must keep its side's copy where that side wrote it. Held at
	// ours' copy alone, Take theirs put theirs' text at ours' place, outside the block whose
	// `allocate` covered it (T6 review round 5). One conflict over both places, from the first
	// copy to the last, whose text between stays merged three-way (both sides' edits there kept
	// whichever is taken). Pairs whose spans overlap (two resources each side added at its own
	// level) are one conflict over all their copies: alone, the second pair lay inside the first's
	// span, was left as it was, and every choice declared it twice (review round 6, twoRes). Only
	// another conflict inside the span makes it the whole file, a `text` conflict; both orders
	// decide alike.
	const spanOf = (x: { cut: Rng; held: Rng }): Rng => ({
		from: Math.min(x.cut.from, x.held.from),
		to: Math.max(x.cut.to, x.held.to),
	});
	const groups: Array<typeof pairs> = [];
	for (const x of [...pairs].sort((a, b) => spanOf(a).from - spanOf(b).from)) {
		const last = groups[groups.length - 1];
		const end = last ? Math.max(...last.map((y) => spanOf(y).to)) : -1;
		if (last && spanOf(x).from < end) last.push(x);
		else groups.push([x]);
	}
	for (const g of groups) {
		const span: Rng = {
			from: Math.min(...g.map((x) => spanOf(x).from)),
			to: Math.max(...g.map((x) => spanOf(x).to)),
		};
		if (busy(span)) {
			const [b0, o0, t0] = d.texts;
			return {
				text: o0,
				conflicts: [
					{
						subject: { kind: 'text' },
						base: b0 || null,
						ours: o0 || null,
						theirs: t0 || null,
						at: { from: 0, to: o0.length },
						atOurs: { from: 0, to: o0.length },
						atBase: { from: 0, to: b0.length },
						both: false,
					},
				],
			};
		}
		/** The span's merged text without the ranges `rs`. */
		const without = (rs: readonly Rng[]): string => {
			let out = '';
			let at = span.from;
			for (const r of [...rs].sort((a, b) => a.from - b.from)) {
				out += slice(text, { from: at, to: r.from });
				at = r.to;
			}
			return out + slice(text, { from: at, to: span.to });
		};
		const [mine, yours] = [without(g.map((x) => x.cut)), without(g.map((x) => x.held))];
		// Where ours' text is the region (one place only): else the region is not ours' own text.
		const i = d.texts[1].indexOf(mine);
		const atOurs =
			i >= 0 && d.texts[1].indexOf(mine, i + 1) < 0 ? { from: i, to: i + mine.length } : null;
		const [head] = g as [(typeof pairs)[number]];
		g.forEach((x, k) => {
			cuts.push({
				cut: x.cut,
				conflict:
					k === 0
						? {
								subject: head.subject,
								base: head.base,
								ours: mine,
								theirs: yours,
								at: span,
								atOurs,
								atBase: head.at,
								both: false,
							}
						: null,
			});
		});
	}

	if (cuts.length === 0) return { text, conflicts: [...conflicts] };
	const removed = cuts.map((c) => c.cut).sort((x, y) => x.from - y.from);
	const shift = (pos: number): number =>
		pos - removed.reduce((n, r) => n + (r.to <= pos ? r.to - r.from : 0), 0);
	let out = '';
	let at = 0;
	for (const r of removed) {
		out += text.slice(at, r.from);
		at = r.to;
	}
	out += text.slice(at);
	const all = [...conflicts, ...cuts.flatMap((c) => (c.conflict ? [c.conflict] : []))]
		.map((c) => ({ ...c, at: { from: shift(c.at.from), to: shift(c.at.to) } }))
		.sort((x, y) => x.at.from - y.at.from);
	return { text: out, conflicts: all };
}
