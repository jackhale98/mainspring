// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the review of a merge shows (phase-4.md 26, 8.3; T14 part two): the new messages, and what each
 * side changed, from `MergeReview.edits` (base, ours and theirs text of every file a side changed).
 * Pure, so that it is tested without a page; part of the Sync panel's lazy chunk.
 *
 * A side's change to a file is the lines between what it shares with the base at the start and at
 * the end: one block, as a reader sees a changed region, not a minimal diff. It is shown, never
 * applied: the merge is already in the text, and views never change the schedule (CLAUDE.md).
 */
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import type { ReviewEdit } from './types';

/** How many lines of a block are shown, each of the removed and the added. */
export const SHOWN_LINES = 6;

/** What one side did to a file. */
export type SideChange =
	| { readonly kind: 'added' }
	| { readonly kind: 'removed' }
	| {
			readonly kind: 'lines';
			/** The first changed line, 1-based, in the base's text. */
			readonly line: number;
			readonly removed: readonly string[];
			readonly added: readonly string[];
			/** Lines of `removed` and `added` that are not shown (past `SHOWN_LINES`). */
			readonly hidden: number;
	  };

/** One file that a side changed, with each side's change (null: that side left it as the base). */
export interface EditRow {
	readonly file: string;
	readonly mine: SideChange | null;
	readonly theirs: SideChange | null;
}

/** How `side` differs from `base`; null when it does not. */
export function changeOf(base: string | null, side: string | null): SideChange | null {
	if (base === side) return null;
	if (base === null) return { kind: 'added' };
	if (side === null) return { kind: 'removed' };
	const a = base.split('\n');
	const b = side.split('\n');
	let head = 0;
	while (head < a.length && head < b.length && a[head] === b[head]) head++;
	let tail = 0;
	while (
		tail < a.length - head &&
		tail < b.length - head &&
		a[a.length - 1 - tail] === b[b.length - 1 - tail]
	) {
		tail++;
	}
	const removed = a.slice(head, a.length - tail);
	const added = b.slice(head, b.length - tail);
	const shownRemoved = removed.slice(0, SHOWN_LINES);
	const shownAdded = added.slice(0, SHOWN_LINES);
	return {
		kind: 'lines',
		line: head + 1,
		removed: shownRemoved,
		added: shownAdded,
		hidden: removed.length - shownRemoved.length + (added.length - shownAdded.length),
	};
}

/** The files a side changed, in the order of the review's edits. */
export function rowsOf(edits: readonly ReviewEdit[]): readonly EditRow[] {
	const rows: EditRow[] = [];
	for (const e of edits) {
		const mine = changeOf(e.base, e.ours);
		const theirs = changeOf(e.base, e.theirs);
		if (mine || theirs) rows.push({ file: e.file, mine, theirs });
	}
	return rows;
}

/** The new messages by severity: errors first, then warnings. */
export function bySeverity(messages: readonly TjpDiagnostic[]): {
	readonly errors: readonly TjpDiagnostic[];
	readonly warnings: readonly TjpDiagnostic[];
} {
	return {
		errors: messages.filter((m) => m.severity === 'error'),
		warnings: messages.filter((m) => m.severity === 'warning'),
	};
}

/** A message as a person reads it: the text, then the hint when there is one. */
export function messageLine(d: Pick<TjpDiagnostic, 'message' | 'hint'>): string {
	return d.hint ? `${d.message} ${d.hint}` : d.message;
}

/** A place in the text that "Show in text" can go to: the message has a file and a range. */
export function placeOf(
	d: Pick<TjpDiagnostic, 'file' | 'from' | 'to' | 'precision'>,
): { file: string; from: number; to: number } | null {
	return d.file !== null && d.precision !== 'none'
		? { file: d.file, from: d.from, to: d.to }
		: null;
}
