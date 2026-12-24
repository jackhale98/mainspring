// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Where two texts that are nearly the same differ, for an incremental parse (file.ts `treeSteps`): linear, unlike
 * the line merge's diff. It may say too much and never too little: outside the ranges the texts are equal.
 */
import type { ChangedRange } from '@lezer/common';
import { splitLines } from './lines';

/** How many lines ahead the two are looked for to meet again. */
const AHEAD = 60;

export function nearRanges(a: string, b: string): ChangedRange[] {
	const [x, y] = [splitLines(a), splitLines(b)];
	let tail = 0;
	const most = Math.min(x.length, y.length);
	while (tail < most && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
	const [n, m] = [x.length - tail, y.length - tail];
	const out: ChangedRange[] = [];
	let [i, j, from, to] = [0, 0, 0, 0];
	const length = (l: readonly string[], at: number, end: number): number => {
		let sum = 0;
		for (let k = at; k < end; k++) sum += l[k]?.length ?? 0;
		return sum;
	};
	while (i < n || j < m) {
		if (i < n && j < m && x[i] === y[j]) {
			from += x[i++]?.length ?? 0;
			to += y[j++]?.length ?? 0;
			continue;
		}
		const [p, q] = meet(x, y, i, j, n, m);
		const [toA, toB] = [from + length(x, i, p), to + length(y, j, q)];
		out.push({ fromA: from, toA, fromB: to, toB });
		[i, j, from, to] = [p, q, toA, toB];
	}
	return out;
}

/** The nearest pair of lines from which two lines are the same again, or the ends. */
function meet(
	x: readonly string[],
	y: readonly string[],
	i: number,
	j: number,
	n: number,
	m: number,
): [number, number] {
	for (let d = 1; d <= AHEAD; d++)
		for (let k = 0; k <= d; k++) {
			const [p, q] = [i + k, j + d - k];
			if (p < n && q < m && x[p] === y[q] && (p + 1 >= n || q + 1 >= m || x[p + 1] === y[q + 1]))
				return [p, q];
		}
	return [n, m];
}
