// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What this device is sending (ADR-0028 #4; store-types.ts `SyncBase.sending`): a fingerprint of every
 * text a write sent and whose answer is not known. A save that was cut off, whose answer was lost or
 * that arrives late is then known again as ours, and not merged against ourselves.
 *
 * - **`remember`** adds what a write is about to send. It is stored before the first byte goes out.
 * - **`recognise`** compares what was read with it. A file with such a text is ours: the text becomes
 *   its base. A file whose text moved on, to ours or to someone else's, needs no fingerprints any more:
 *   every upload of it was made on the version before, and the service refuses it now. Keeping them
 *   would be wrong: someone may later bring back a text we once sent, and it would be taken for ours.
 * - **`without`** is what stays after a write that was answered: the files it did not hold. Such a file
 *   is back at its base text here, but an upload of it that was given up can still arrive.
 */
import { encodePlanFile } from '../storage/codec';
import { MAX_SENDING, type DecodedFiles, type SyncBase } from '../storage/store-types';
import type { WorkspacePath } from '../storage/types';
import type { Texts } from './queue';

export type Sending = NonNullable<SyncBase['sending']>;

/** The SHA-256 of a text's bytes, in hex. */
export async function fingerprint(text: string): Promise<string> {
	const hash = await crypto.subtle.digest('SHA-256', encodePlanFile(text) as BufferSource);
	return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** `old` with the texts of `paths` in `files` added, the newest last (module comment). */
export async function remember(
	old: SyncBase['sending'],
	files: Texts,
	paths: readonly WorkspacePath[],
): Promise<Sending> {
	const out = new Map(old ?? []);
	for (const p of paths) {
		const f = await fingerprint(files.get(p) ?? '');
		const before = (out.get(p) ?? []).filter((x) => x !== f);
		out.set(p, [...before, f].slice(-MAX_SENDING));
	}
	return out;
}

/** The base once `theirs` was read (module comment); null when nothing in it changes. */
export async function recognise(base: SyncBase, theirs: DecodedFiles): Promise<SyncBase | null> {
	if (!base.sending?.size) return null;
	const sending = new Map(base.sending);
	const files = new Map(base.files);
	const kept = new Set(base.kept);
	const lossy = new Set(base.lossy);
	for (const [p, sent] of base.sending) {
		const text = theirs.files.get(p);
		if (text === undefined) {
			// Not there. An upload that adds it can still arrive; one that changes it cannot.
			if (files.has(p) && !kept.has(p)) sending.delete(p);
			continue;
		}
		// As it was: an upload can still arrive.
		if (text === files.get(p) && !kept.has(p)) continue;
		// Bytes that are not UTF-8 are never ours: we write text.
		if (!theirs.lossy.has(p) && sent.includes(await fingerprint(text))) {
			files.set(p, text);
			kept.delete(p);
			lossy.delete(p);
		}
		sending.delete(p);
	}
	if (sending.size === base.sending.size) return null;
	return { ...base, files, kept, lossy, sending: sending.size > 0 ? sending : null };
}

/** `sending` without `paths`; null when nothing is left. */
export function without(
	sending: SyncBase['sending'],
	paths: readonly WorkspacePath[],
): Sending | null {
	const out = new Map(sending ?? []);
	for (const p of paths) out.delete(p);
	return out.size > 0 ? out : null;
}
