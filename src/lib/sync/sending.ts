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
 * - **`recognise`** finds, for each of these files, the text that arrived. That text is what this device
 *   and the others both went on from, so it becomes the base, whole, and the merge does the rest.
 *   - What was read is a sent text: that one.
 *   - Else the service's history says which (`StorageProvider.held`), also when the file is as it was:
 *     someone may have put it back, and that is his change. None: the base stays.
 *   - The history cannot say: a sent text counts only when nothing of it is missing in what was read
 *     (merging it in changes nothing). Else the base stays, so that a doubt is a question.
 *   A file whose text moved on needs its sent texts no more: each upload was made on the version before,
 *   and the service refuses it now. One that is as it was keeps them, and so does one that is missing or
 *   empty: an upload that puts it back can still arrive.
 */
import { MAX_SENDING, type SyncBase } from '../storage/store-types';
import type { WorkspacePath } from '../storage/types';
import type { FileMerge } from '../tjp/merge/types';
import type { Texts } from './queue';

export type Sending = NonNullable<SyncBase['sending']>;

/** How `recognise` finds out what arrived. */
export interface Asks {
	/** `StorageProvider.held` since the base's revision; undefined when the history cannot say. */
	held(path: WorkspacePath, sent: readonly string[]): Promise<number | null | undefined>;
	/** The merge of one file (merge-flow.ts `merge`). */
	merge(path: WorkspacePath, base: string, ours: string, theirs: string): Promise<FileMerge>;
}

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

/** The text of a file at the service as `base` knows it; undefined when it was not there. */
const known = (base: SyncBase, p: WorkspacePath): string | undefined =>
	base.kept.has(p) ? undefined : base.files.get(p);

/** The base once `theirs` was read (module comment); null when nothing in it changes. */
export async function recognise(
	base: SyncBase,
	theirs: Texts,
	asks: Asks,
): Promise<SyncBase | null> {
	if (!base.sending?.size) return null;
	const sending = new Map(base.sending);
	const files = new Map(base.files);
	const kept = new Set(base.kept);
	for (const [p, sent] of base.sending) {
		const text = theirs.get(p);
		const next = await arrived(p, base.files.get(p) ?? '', sent, text, asks);
		if (next !== undefined) {
			files.set(p, next);
			kept.delete(p);
		}
		if (text && (next !== undefined || text !== known(base, p))) sending.delete(p);
	}
	const same = [...base.sending.keys()].every(
		(p) => sending.has(p) && files.get(p) === base.files.get(p) && kept.has(p) === base.kept.has(p),
	);
	if (same) return null;
	return { ...base, files, kept, sending: sending.size > 0 ? sending : null };
}

/** Which of `sent` arrived (module comment); undefined when none did, or it cannot be said. */
async function arrived(
	p: WorkspacePath,
	was: string,
	sent: readonly string[],
	theirs: string | undefined,
	asks: Asks,
): Promise<string | undefined> {
	if (theirs !== undefined && sent.includes(theirs)) return theirs;
	const i = await asks.held(p, sent);
	if (i !== undefined) return i === null ? undefined : sent[i];
	if (theirs === undefined) return undefined;
	for (const text of [...sent].reverse()) {
		const m = await asks.merge(p, was, text, theirs);
		if (m.conflicts.length === 0 && m.text === theirs) return text;
	}
	return undefined;
}

/**
 * Whether `next`, made by `recognise`, says that a text arrived in a file that was read as it had been,
 * or missing, or empty. Someone made it so again, or the text arrived only after the reading.
 */
export function perhapsLate(base: SyncBase, next: SyncBase, theirs: Texts): boolean {
	return [...next.files].some(
		([p, text]) =>
			(text !== base.files.get(p) || next.kept.has(p) !== base.kept.has(p)) &&
			(!theirs.get(p) || theirs.get(p) === known(base, p)),
	);
}
