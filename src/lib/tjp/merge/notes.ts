// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Runs of status notes (`journalentry`, ADR-0029) in the keyed merge (keyed.ts). TaskJuggler reads a
 * task's notes by their dates, whatever their order in the text, so notes merge as a set: the ones a side
 * removed go, and the ones the sides added stand there in date order. So two people who each add a note
 * to one task get both, whichever side is ours. A note both sides have is never in a run: it lies between
 * two of them, so the run's place among the others is right already.
 *
 * A note one side changed is one removed and one added. When both sides took the same note away and one of them
 * put something there, they may have changed it in two ways, or one changed what the other removed: the
 * run is left to the usual rules, which make it a conflict. So is a run with anything else in it: another
 * statement, two on one line, a macro, a date that is not plain, a note that is there twice, or one that a
 * side took away while the other changed the comment above it.
 */
import type { SyntaxNode } from '@lezer/common';
import { statementHead, statementKeyword } from '../tree';
import type { Element } from './elements';
import { emit, SIDES, textOf, type Cx, type SideIx, type Tri } from './emit';

interface Note {
	readonly s: SideIx;
	readonly e: Element;
	/** The statement's lines without the comments above it. */
	readonly said: string;
	/** The same with those comments. */
	readonly whole: string;
	readonly date: number;
}

/** The instant a plain date names as if it were UTC: both sides write in the plan's zone. */
function dateOf(st: SyntaxNode, text: string): number | null {
	const d = statementHead(st)?.nextSibling;
	const m = d && /^(\d+)-(\d+)-(\d+)(?:-(\d+):(\d+)(?::(\d+))?)?$/.exec(text.slice(d.from, d.to));
	if (!m) return null;
	const n = (i: number): number => Number(m[i] ?? 0);
	return Date.UTC(n(1), n(2) - 1, n(3), n(4), n(5), n(6));
}

/** A side's notes, or null when something else is in its run. */
function notesOf(cx: Cx, s: SideIx, run: readonly Element[]): Note[] | null {
	const out: Note[] = [];
	for (const e of run) {
		const st = e.kind === 'stmt' && e.stmts.length === 1 ? e.stmts[0] : undefined;
		const text = cx.sides[s].text;
		if (!st || statementKeyword(st, text) !== 'journalentry') return null;
		const date = dateOf(st, text);
		const said = textOf(cx, s, { from: e.lead, to: e.to }).trim();
		if (date === null || said.includes('${') || out.some((n) => n.said === said)) return null;
		out.push({ s, e, said, whole: textOf(cx, s, e).trim(), date });
	}
	return out;
}

/**
 * How many elements at one end (0 the start, -1 the end) of two bodies both sides made are the same and no
 * statement: the line of the brace.
 */
function braces(cx: Cx, [o, a, b]: Tri<Element[]>, end: 0 | -1): 0 | 1 {
	const [x, y] = [a.at(end), b.at(end)];
	const alike = x && y && x.kind !== 'stmt' && textOf(cx, 1, x) === textOf(cx, 2, y);
	return o.length === 0 && alike ? 1 : 0;
}

/** Merges a run of status notes (module comment); false when it is not one, and nothing is written. */
export function emitNotes(cx: Cx, run: Tri<Element[]>): boolean {
	const p = braces(cx, run, 0);
	const q = Math.min(run[1].length, run[2].length) > p ? braces(cx, run, -1) : 0;
	const [o, a, b] = SIDES.map((s) =>
		notesOf(cx, s, s === 0 ? run[s] : run[s].slice(p, run[s].length - q)),
	);
	if (!o || !a || !b || o.length + a.length + b.length === 0) return false;
	const has = (list: readonly Note[], n: Note): boolean => list.some((x) => x.said === n.said);
	const added = [...a.filter((n) => !has(o, n)), ...b.filter((n) => !has(o, n) && !has(a, n))];
	for (const n of o) {
		const kept = [...a, ...b].filter((x) => x.said === n.said);
		if (kept.length === 2 || kept.some((x) => x.whole !== n.whole)) return false;
		if (kept.length === 0 && added.length > 0) return false;
	}
	added.sort((x, y) => x.date - y.date || (x.said < y.said ? -1 : 1));
	const mine = run[1].map((e) => ({ from: e.from, to: e.to }));
	for (const r of mine.slice(0, p)) emit(cx, 1, r);
	for (const n of added) emit(cx, n.s, { from: n.e.from, to: n.e.to });
	for (const r of mine.slice(mine.length - q)) emit(cx, 1, r);
	return true;
}
