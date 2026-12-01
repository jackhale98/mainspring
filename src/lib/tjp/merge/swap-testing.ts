// SPDX-License-Identifier: GPL-2.0-or-later
// Helpers for the swap tests (swap.test.ts, ends.test.ts): one plan merged both ways round must
// give the same conflicts with their sides swapped, and every resolution of each must keep what
// both sides hold and double nothing (resolution-testing.ts).
import { expect } from 'vitest';
import { merge1 } from './testing';
import { resolutionProblems } from './resolution-testing';
import type { MergeConflict } from './types';

export const H = 'project p "P" 2027-01-04 +3m\n';

/** A conflict as both orders must agree on it: ours and theirs swapped for the second order. */
export const said = (c: MergeConflict, swap: boolean): string => {
	const s = c.subject;
	const flip = { 'deleted-ours': 'deleted-theirs', 'deleted-theirs': 'deleted-ours' } as const;
	const change = (x: string): string =>
		swap && (x === 'deleted-ours' || x === 'deleted-theirs') ? flip[x] : x;
	const what = s.kind === 'attribute' ? s.attr : s.kind === 'text' ? '' : change(s.change);
	return `${s.kind}|${what}|${c.base}|${swap ? c.theirs : c.ours}|${swap ? c.ours : c.theirs}`;
};

/**
 * Both orders' merges of one file `plan.tjp`, checked to give the same conflicts and to resolve
 * without losing or doubling a statement; the merged texts and ours-first conflicts.
 */
export function both(base: string, a: string, b: string): { ab: string; ba: string; c: string[] } {
	const ab = merge1(base, a, b);
	const ba = merge1(base, b, a);
	const c = ab.conflicts.map((x) => said(x, false)).sort();
	expect(ba.conflicts.map((x) => said(x, true)).sort()).toEqual(c);
	const f = (t: string): Record<string, string> => ({ 'plan.tjp': t });
	expect(resolutionProblems('plan.tjp', f(base), f(a), f(b), ab)).toEqual([]);
	expect(resolutionProblems('plan.tjp', f(base), f(b), f(a), ba)).toEqual([]);
	return { ab: ab.files.get('plan.tjp') ?? '', ba: ba.files.get('plan.tjp') ?? '', c };
}

/** The kinds of conflicts (`block|added-twice`), sorted. */
export const kinds = (c: readonly string[]): string[] =>
	c.map((x) => x.split('|').slice(0, 2).join('|')).sort();

export const count = (text: string, re: RegExp): number => text.match(re)?.length ?? 0;
