// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "Needs review" (phase-4.md 26; sync/types.ts, the module comment's "Needs review"; the caller's
 * half of tjp/merge/types.ts G3): which engine messages of a merged schedule are new. Pure.
 *
 * - A message's key is its level and id (`warning:priority_inversion`); fatal, error and warning
 *   count, info and debug do not.
 * - A key is **over** when the merged text has it more often than the two sides bring together:
 *   count(merged) > max(0, count(ours) + count(theirs) − count(base)) (phase-4.md 26, with its
 *   floor; T7 review M3: a max with each side alone hid a real interaction, a message ours fixed
 *   that the merge brings back elsewhere).
 *   Without the base's and theirs' results (their runs failed), only ours counts, which can only
 *   find more to review, never less.
 * - Later checks count **again** against what was allowed (`stillOver`): the text fixed is the
 *   count back within it.
 */
import type { EngineMessage, ScheduleResult } from '../../engine/protocol';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';

export type Counts = ReadonlyMap<string, number>;

const COUNTED = new Set<EngineMessage['level']>(['fatal', 'error', 'warning']);

/** The counted messages of a result, by key (module comment). */
export function countsOf(r: Pick<ScheduleResult, 'messages'>): Map<string, number> {
	const out = new Map<string, number>();
	for (const m of r.messages) {
		if (!COUNTED.has(m.level)) continue;
		const k = `${m.level}:${m.id}`;
		out.set(k, (out.get(k) ?? 0) + 1);
	}
	return out;
}

/** Whether a key is an error (fatal or error) rather than a warning. */
export const isErrorKey = (k: string): boolean => k.startsWith('error:') || k.startsWith('fatal:');

/**
 * The keys of `merged` over what the sides allow, each with that allowance (module comment).
 * `theirs` and `base` are null when they could not be scheduled.
 */
export function overOf(
	merged: Counts,
	ours: Counts,
	theirs: Counts | null,
	base: Counts | null,
): Map<string, number> {
	const over = new Map<string, number>();
	for (const [k, n] of merged) {
		const o = ours.get(k) ?? 0;
		const allowed = theirs && base ? Math.max(0, o + (theirs.get(k) ?? 0) - (base.get(k) ?? 0)) : o;
		if (n > allowed) over.set(k, allowed);
	}
	return over;
}

/** The keys of `over` that `now` still has more often than allowed, in `over`'s order. */
export function stillOver(over: Counts, now: Counts): string[] {
	return [...over].filter(([k, allowed]) => (now.get(k) ?? 0) > allowed).map(([k]) => k);
}

/**
 * The engine diagnostics of a checked text that the keys name (a fatal or an error is a
 * diagnostic of severity 'error'), in the text's order.
 */
export function messagesOf(
	diagnostics: readonly TjpDiagnostic[],
	keys: readonly string[],
): TjpDiagnostic[] {
	const want = new Set<string>();
	for (const k of keys) {
		const at = k.indexOf(':');
		const id = k.slice(at + 1);
		want.add(`${isErrorKey(k) ? 'error' : 'warning'}:${id}`);
	}
	return diagnostics.filter(
		(d) => d.source === 'engine' && want.has(`${d.severity}:${d.messageId}`),
	);
}
