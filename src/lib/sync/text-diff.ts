// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What changed in a file's text, as lines to read (phase-4.md 44, "Text changes"): the Commit sheet and past
 * versions show it. The merge's own line diff (tjp/merge/hunks.ts) finds the changes; here they get a few
 * unchanged lines around them, their line numbers, and, where a line was changed rather than added or
 * removed, the part of it that differs. Display only: nothing is written from it.
 */
import { large } from '../tjp/merge/hunks';
import { splitLines } from '../tjp/merge/lines';

export interface DiffRow {
	readonly kind: 'same' | 'del' | 'add';
	/** The line number, from 1, in the old text (`del`, `same`) and in the new one (`add`, `same`). */
	readonly old: number | null;
	readonly now: number | null;
	/** Without its line end; a carriage return that is part of the change shows as a sign. */
	readonly text: string;
	/** The part that differs from the line it replaces, as offsets in `text`; null for the whole line. */
	readonly mark: readonly [number, number] | null;
	/** A changed line that ends the file without a line end. */
	readonly noEnd: boolean;
}

export interface FileDiff {
	readonly added: number;
	readonly removed: number;
	/** The changes with their context; the lines between two of them did not change. */
	readonly hunks: readonly (readonly DiffRow[])[];
}

const CONTEXT = 3;

/** The part of `a` and of `b` between their common start and their common end. */
function differing(a: string, b: string): [readonly [number, number], readonly [number, number]] {
	const max = Math.min(a.length, b.length);
	let s = 0;
	while (s < max && a[s] === b[s]) s++;
	let e = 0;
	while (e < max - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
	return [
		[s, a.length - e],
		[s, b.length - e],
	];
}

/** The lines that differ between two texts of a file; null is a file that is not there. */
export function fileDiff(before: string | null, after: string | null): FileDiff {
	const o = splitLines(before ?? '');
	const x = splitLines(after ?? '');
	const found = large(o, x, [0, o.length, 0, x.length], true);
	const hunks: DiffRow[][] = [];
	let rows: DiffRow[] = [];
	let added = 0;
	let removed = 0;
	const same = (from: number, to: number, shift: number): void => {
		for (let i = from; i < to; i++) {
			const text = (o[i] ?? '').replace(/\r?\n$/, '');
			rows.push({ kind: 'same', old: i + 1, now: i + shift + 1, text, mark: null, noEnd: false });
		}
	};
	const changed = (line: string) => ({
		text: line.replace(/\n$/, '').replaceAll('\r', '␍'),
		noEnd: !line.endsWith('\n'),
	});
	found.forEach((h, n) => {
		const last = found[n - 1];
		const shift = h.xS - h.oS;
		if (last && h.oS - last.oE <= 2 * CONTEXT) same(last.oE, h.oS, shift);
		else {
			if (last) {
				same(last.oE, last.oE + CONTEXT, last.xE - last.oE);
				hunks.push(rows);
				rows = [];
			}
			same(Math.max(0, h.oS - CONTEXT), h.oS, shift);
		}
		const dels = o.slice(h.oS, h.oE).map(changed);
		const adds = x.slice(h.xS, h.xE).map(changed);
		// As many lines as before: each new line replaces the old one at its place.
		const pairs =
			dels.length === adds.length ? dels.map((d, i) => differing(d.text, adds[i]!.text)) : [];
		dels.forEach((d, i) =>
			rows.push({ kind: 'del', old: h.oS + i + 1, now: null, ...d, mark: pairs[i]?.[0] ?? null }),
		);
		adds.forEach((a, i) =>
			rows.push({ kind: 'add', old: null, now: h.xS + i + 1, ...a, mark: pairs[i]?.[1] ?? null }),
		);
		removed += dels.length;
		added += adds.length;
	});
	const end = found.at(-1);
	if (end) {
		same(end.oE, Math.min(o.length, end.oE + CONTEXT), end.xE - end.oE);
		hunks.push(rows);
	}
	return { added, removed, hunks };
}
