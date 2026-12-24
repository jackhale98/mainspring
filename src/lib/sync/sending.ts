// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What this device is sending (ADR-0028 #4; store-types.ts `SyncBase.sending`): the text of every upload
 * whose answer is not known. A save that was cut off, whose answer was lost or that arrives late is then
 * known again as ours, also under what someone else typed on it, and not merged against ourselves.
 *
 * - **`remember`** adds what a write is about to send. It is stored before the first byte goes out.
 * - **`unsent`** takes out again what that write did not send.
 * - **`without`** is what stays after a write that was answered: the files it did not hold. Such a file
 *   is back at its base text here, but an upload of it that was given up can still arrive.
 * - **`recognise`** compares what was read with it, file by file, the newest text first:
 *   - A file with a sent text is ours, and so is one in which nothing of a sent text is missing (merging
 *     that text into theirs changes nothing). The sent text becomes the base.
 *   - Someone may have changed one of the places we changed. The rest of our changes arrived all the
 *     same: the base gets what arrived of the text of which most did. Whether that place did cannot be
 *     known: he typed over what we sent, or over the text before it. Of these the base gets, place by
 *     place, the one with which the person is asked, so nothing is dropped unseen.
 *   - A sent text with a change that is not in theirs at all did not arrive.
 *   A file whose text moved on needs its sent texts no more: each upload was made on the version before,
 *   and the service refuses it now.
 */
import { MAX_SENDING, type DecodedFiles, type SyncBase } from '../storage/store-types';
import type { WorkspacePath } from '../storage/types';
import type { FileMerge, MergeConflict } from '../tjp/merge/types';
import type { Texts } from './queue';

export type Sending = NonNullable<SyncBase['sending']>;

/** The merge of one file (merge-flow.ts `merge`). */
export type MergeOne = (
	path: WorkspacePath,
	base: string,
	ours: string,
	theirs: string,
) => Promise<FileMerge>;

/** `old` with the texts of `paths` in `files` added, the newest last (module comment). */
export function remember(
	old: SyncBase['sending'],
	files: Texts,
	paths: readonly WorkspacePath[],
): Sending {
	const out = new Map(old ?? []);
	for (const p of paths) {
		const text = files.get(p) ?? '';
		const before = (out.get(p) ?? []).filter((x) => x !== text);
		out.set(p, [...before, text].slice(-MAX_SENDING));
	}
	return out;
}

/** `now` with `paths` as they were in `before`; null when nothing is left. */
export function unsent(
	now: SyncBase['sending'],
	before: SyncBase['sending'],
	paths: readonly WorkspacePath[],
): Sending | null {
	const out = new Map(now ?? []);
	for (const p of paths) {
		const texts = before?.get(p);
		if (texts) out.set(p, texts);
		else out.delete(p);
	}
	return out.size > 0 ? out : null;
}

/** `sending` without `paths`; null when nothing is left. */
export function without(
	sending: SyncBase['sending'],
	paths: readonly WorkspacePath[],
): Sending | null {
	return unsent(sending, null, paths);
}

/** The base once `theirs` was read (module comment); null when nothing in it changes. */
export async function recognise(
	base: SyncBase,
	ours: Texts,
	theirs: DecodedFiles,
	merge: MergeOne,
): Promise<SyncBase | null> {
	if (!base.sending?.size) return null;
	const sending = new Map(base.sending);
	const files = new Map(base.files);
	const kept = new Set(base.kept);
	for (const [p, sent] of base.sending) {
		const text = theirs.files.get(p);
		if (text === undefined) {
			// Not there. An upload that adds it can still arrive; one that changes it cannot.
			if (files.has(p) && !kept.has(p)) sending.delete(p);
			continue;
		}
		// As it was: an upload can still arrive.
		if (text === files.get(p) && !kept.has(p)) continue;
		const was = files.get(p) ?? '';
		const next = await arrived(p, was, sent, ours.get(p) ?? was, text, merge);
		if (next !== was) {
			files.set(p, next);
			kept.delete(p);
		}
		sending.delete(p);
	}
	if (sending.size === base.sending.size) return null;
	return { ...base, files, kept, sending: sending.size > 0 ? sending : null };
}

/** The base text of one file, by what of `sent` is in `theirs` (module comment). */
async function arrived(
	p: WorkspacePath,
	was: string,
	sent: readonly string[],
	ours: string,
	theirs: string,
	merge: MergeOne,
): Promise<string> {
	if (sent.includes(theirs)) return theirs;
	const newest = [...sent].reverse();
	let base = await most(p, was, newest, theirs, merge);
	const asks = async (b: string) => (await merge(p, b, ours, theirs)).conflicts.length;
	let now = await asks(base);
	for (const text of newest) {
		// Where theirs is neither the base nor what we sent: from the last place to the first, so that
		// the places before it stay where they are.
		const { conflicts } = await merge(p, text, base, theirs);
		for (const c of byPlace(conflicts, 'atOurs')) {
			const other = put(base, [c], 'atOurs', 'base');
			const n = other === null ? 0 : await asks(other);
			if (n > now) [base, now] = [other!, n];
		}
	}
	return base;
}

/** `was` with what arrived of the sent text of which most did: only one of them can have arrived. */
async function most(
	p: WorkspacePath,
	was: string,
	newest: readonly string[],
	theirs: string,
	merge: MergeOne,
): Promise<string> {
	/** Whether every change in `text` is in `all` too. */
	const holds = async (all: string, text: string) => {
		const m = await merge(p, was, text, all);
		return m.conflicts.length === 0 && m.text === all;
	};
	let best = { base: was, left: Infinity };
	for (const text of newest) {
		const { text: merged, conflicts } = await merge(p, was, text, theirs);
		if (put(merged ?? '', conflicts, 'at', 'theirs') !== theirs) continue;
		const base = put(text, conflicts, 'atOurs', 'base');
		if (base === null || (await holds(best.base, base))) continue;
		if (conflicts.length < best.left || (await holds(base, best.base)))
			best = { base, left: conflicts.length };
	}
	return best.base;
}

/** The conflicts from the last place to the first. */
const byPlace = (conflicts: readonly MergeConflict[], at: 'at' | 'atOurs'): MergeConflict[] =>
	[...conflicts].sort((x, y) => (y[at]?.from ?? 0) - (x[at]?.from ?? 0));

/** `text` with one side of each conflict at its place; null when one has no single place there. */
function put(
	text: string,
	conflicts: readonly MergeConflict[],
	at: 'at' | 'atOurs',
	side: 'base' | 'theirs',
): string | null {
	let out = text;
	let end = Infinity;
	for (const c of byPlace(conflicts, at)) {
		const r = c[at];
		if (!r || r.to > end) return null;
		out = out.slice(0, r.from) + (c[side] ?? '') + out.slice(r.to);
		end = r.from;
	}
	return out;
}
