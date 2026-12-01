// SPDX-License-Identifier: GPL-2.0-or-later
// The resolution check for the merge tests (T6 review of the swap fixes): taking ours everywhere
// and taking theirs everywhere must each keep every statement both sides hold (as often as the
// side with fewer copies), and hold none more often than either side does. A clean merge is
// checked the same way. Symmetry alone did not catch an addition both sides made that a
// conflict offered on one side only, so "take theirs" lost what theirs wrote.
import type { SyntaxNode } from '@lezer/common';
import { parseTjp } from '../document';
import { statementsIn } from '../tree';
import { blockKind, statementKey } from './hints';
import { contextOf, filesOf, resolveEach } from './testing';
import { mergeWorkspace } from '../../sync/merge';
import type { WorkspaceMerge } from './types';

export type Texts = Readonly<Record<string, string>>;

/** A statement's text without spacing or a trailing comment. */
const said = (text: string, st: SyntaxNode): string =>
	text
		.slice(st.from, st.to)
		.replace(/\s+/g, ' ')
		.replace(/\s*(#|\/\/).*$/, '')
		.trim();

/**
 * How often each statement occurs, twice over: by its full path of blocks (`file/task:a/task:b|
 * priority 3`) and by its owning block only (`task:b|priority 3`). A statement counts as lost or
 * doubled only when both counts say so: a side whose block nests under another (a misindented
 * `}` in a generated plan) gives other paths for the same statements, which is not the merge's.
 * A resource declaration counts by its id alone (TaskJuggler's resource ids are global): one
 * side's `resource joe` inside `rev` and the other's at the top level are one resource, and
 * Take theirs puts theirs' at ours' place. A statement is doubled only when a side holds it and
 * its count by its text alone rose too: one side renaming a task while the other edits a
 * statement in it gives that statement under a name neither side has, once, and a statement
 * merge of two edits to different lines of one statement (a `leaves` list) gives a statement
 * neither side has. A resource both sides declare in different blocks is
 * not counted as doubled: that is an interaction across blocks the merge leaves to the engine
 * (types.ts G3, `resource_exists`, which the sync controller turns into "needs review").
 */
export interface Counts {
	readonly full: Map<string, number>;
	readonly own: Map<string, number>;
	/** Each full key's key by owning block. */
	readonly owner: Map<string, string>;
	/** By the statement's text (or block's kind and id) alone, and each full key's such key. */
	readonly bare: Map<string, number>;
	readonly bareOf: Map<string, string>;
	/** The blocks each resource is declared in (paths). */
	readonly where: Map<string, Set<string>>;
}

export function counts(entry: string, files: Texts): Counts {
	const tops = contextOf(entry, files).includes.tops;
	const full = new Map<string, number>();
	const own = new Map<string, number>();
	const owner = new Map<string, string>();
	const bare = new Map<string, number>();
	const bareOf = new Map<string, string>();
	const where = new Map<string, Set<string>>();
	const add = (m: Map<string, number>, k: string): void => {
		m.set(k, (m.get(k) ?? 0) + 1);
	};
	for (const [f, t] of Object.entries(files)) {
		const both = (k: string, o: string, x: string): void => {
			add(full, k);
			add(own, o);
			add(bare, x);
			owner.set(k, o);
			bareOf.set(k, x);
		};
		const walk = (node: SyntaxNode, path: string, by: string): void => {
			for (const st of statementsIn(node)) {
				const body = st.getChild('Body');
				const kind = blockKind(st);
				const seg = `${kind}:${statementKey(st, t) ?? '?'}`;
				// A resource's id is global, wherever it is declared: counted by id alone.
				if (kind === 'resource') {
					both(seg, seg, seg);
					where.set(seg, (where.get(seg) ?? new Set()).add(path));
				} else if (kind && body) both(`${path}/${seg}`, `${by}/${seg}`, `/${seg}`);
				else both(`${path}|${said(t, st)}`, `${by}|${said(t, st)}`, `|${said(t, st)}`);
				if (kind && body) walk(body, `${path}/${seg}`, seg);
			}
		};
		walk(parseTjp(t, { top: tops.get(f) ?? 'global' }).topNode, f, f);
	}
	return { full, own, owner, bare, bareOf, where };
}

export function mergeOf(entry: string, base: Texts, ours: Texts, theirs: Texts): WorkspaceMerge {
	return mergeWorkspace(filesOf(base), filesOf(ours), filesOf(theirs), contextOf(entry, ours));
}

/** What each resolution of a merge loses or doubles (module comment); empty when none. */
export function resolutionProblems(
	entry: string,
	ours: Texts,
	theirs: Texts,
	m: WorkspaceMerge,
): string[] {
	const [ca, cb] = [counts(entry, ours), counts(entry, theirs)];
	const outs: Array<[string, Texts]> =
		m.conflicts.length === 0
			? [['clean', Object.fromEntries(m.files)]]
			: (['ours', 'theirs'] as const).map((take) => [
					`take ${take}`,
					Object.fromEntries(resolveEach(m, take)),
				]);
	const out: string[] = [];
	for (const [label, files] of outs) {
		const cr = counts(entry, files);
		const flagged = (by: 'full' | 'own' | 'bare'): { lost: Set<string>; doubled: Set<string> } => {
			const [a, b, r] = [ca[by], cb[by], cr[by]];
			const lost = new Set<string>();
			const doubled = new Set<string>();
			for (const [k, n] of a) if ((r.get(k) ?? 0) < Math.min(n, b.get(k) ?? 0)) lost.add(k);
			for (const [k, n] of r) {
				const most = Math.max(a.get(k) ?? 0, b.get(k) ?? 0);
				if (most > 0 && n > most) doubled.add(k);
			}
			return { lost, doubled };
		};
		const [f, o, x] = [flagged('full'), flagged('own'), flagged('bare')];
		const bareOf = (k: string): string =>
			ca.bareOf.get(k) ?? cb.bareOf.get(k) ?? cr.bareOf.get(k) ?? k;
		const by = (k: string): string => ca.owner.get(k) ?? cb.owner.get(k) ?? cr.owner.get(k) ?? k;
		for (const k of f.lost) if (o.lost.has(by(k))) out.push(`${label}: lost ${k}`);
		const across = (k: string): boolean => {
			const [wa, wb] = [ca.where.get(k), cb.where.get(k)];
			return !!wa && !!wb && [...wb].some((w) => !wa.has(w));
		};
		for (const k of f.doubled)
			if (o.doubled.has(by(k)) && x.doubled.has(bareOf(k)) && !across(k))
				out.push(`${label}: doubled ${k}`);
	}
	return out;
}
