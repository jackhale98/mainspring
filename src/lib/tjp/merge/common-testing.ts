// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The edits two sides made alike, for the "merged plans schedule" property
 * (tests/fidelity/merge.property.test.ts): its bound on a message, count(merged) <= count(ours) +
 * count(theirs) - count(base), holds when the two sides' edits are independent. An edit both sides
 * made alike is taken once by a three-way merge (equal changes merge cleanly), so the base is the
 * wrong reference for it: a warning both sides fixed alike is subtracted twice, and the merged
 * plan, which keeps every other instance of that warning, reads as having one too many (nightly
 * 2026-12-10, seed 1130184382: both sides drew `removeAttr note` on one task, which fixed one of
 * the base's two `attr_overwrite` warnings). The reference is the base with those common edits
 * made: count(merged) <= count(ours) + count(theirs) - count(common). With nothing in common it is
 * the base, and the bound is unchanged.
 *
 * Common edits are found apart from the merge (node-diff3 `diffIndices` of the base against each
 * side, which the merge uses only on small chunks): a two-way hunk is common when both sides
 * replace the same base lines by the same lines. Two diffs that place one edit differently among
 * repeated lines find less in common: for a shared fix that makes the bound stricter, for a shared
 * edit that adds a message it falls back to the base's bound, never looser than that.
 */
import { diffIndices } from 'node-diff3';
import { splitLines } from './lines';

type Texts = Readonly<Record<string, string>>;

/** The hunks of `o` to `x`, by key (base start, base length, new lines), with their new lines. */
function hunks(
	o: readonly string[],
	x: readonly string[],
): Map<string, [number, number, string[]]> {
	const out = new Map<string, [number, number, string[]]>();
	for (const h of diffIndices(o as string[], x as string[])) {
		const [oS, oN] = h.buffer1;
		const [xS, xN] = h.buffer2;
		const lines = x.slice(xS, xS + xN);
		out.set(JSON.stringify([oS, oN, lines]), [oS, oN, lines]);
	}
	return out;
}

/** `o` with only the hunks that `a` and `b` both make. */
export function commonText(o: string, a: string, b: string): string {
	if (a === b) return a;
	if (a === o || b === o) return o;
	const ol = splitLines(o);
	const hb = hunks(ol, splitLines(b));
	const shared = [...hunks(ol, splitLines(a))].filter(([k]) => hb.has(k)).map(([, h]) => h);
	const out = [...ol];
	for (const [oS, oN, lines] of shared.sort((x, y) => y[0] - x[0])) out.splice(oS, oN, ...lines);
	return out.join('');
}

/**
 * The files of `base` with the edits both sides made alike: a file both sides changed is its
 * `commonText`; a file both added alike is added; a file both removed is removed.
 */
export function commonEdits(base: Texts, a: Texts, b: Texts): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [path, o] of Object.entries(base)) {
		const [x, y] = [a[path], b[path]];
		if (x === undefined && y === undefined) continue;
		out[path] = x === undefined || y === undefined ? o : commonText(o, x, y);
	}
	for (const [path, x] of Object.entries(a)) {
		if (!(path in base) && b[path] === x) out[path] = x;
	}
	return out;
}
