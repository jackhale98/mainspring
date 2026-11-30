// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Bytes on the way to and from GitHub (endpoints.ts, "Bytes"; ADR-0003): base64 both ways, never
 * through text, and git's blob id, so the provider can tell an unchanged file without uploading
 * it and check that what GitHub stored or sent is exactly these bytes.
 */

const CHUNK = 0x8000;

/** Standard base64 (no line breaks) of `bytes`. */
export function bytesToBase64(bytes: Uint8Array): string {
	let s = '';
	for (let i = 0; i < bytes.length; i += CHUNK) {
		s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
	}
	return btoa(s);
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The bytes of base64 that may hold line breaks (GitHub's blobs do); null when it is not base64. */
export function base64ToBytes(text: string): Uint8Array | null {
	const clean = text.replace(/[\r\n]/g, '');
	if (!BASE64.test(clean) || clean.length % 4 !== 0) return null;
	let bin: string;
	try {
		bin = atob(clean);
	} catch {
		return null;
	}
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

const encoder = new TextEncoder();

/** Git's id of a blob with these bytes: SHA-1 of `blob <size>\0` and the bytes, as hex. */
export async function gitBlobSha(bytes: Uint8Array): Promise<string> {
	const head = encoder.encode(`blob ${bytes.length}\0`);
	const all = new Uint8Array(head.length + bytes.length);
	all.set(head);
	all.set(bytes, head.length);
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', all));
	return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}
