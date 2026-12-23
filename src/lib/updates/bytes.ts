// SPDX-License-Identifier: GPL-2.0-or-later
/** Bytes for the update links: a writer and a bounded reader, a checksum, base64url, and `refOf`. */

/** Thrown by `Reader` for anything it cannot read; codec.ts answers `damaged`. */
export class Unreadable extends Error {}

export class Writer {
	readonly #out: number[] = [];

	byte(n: number): this {
		this.#out.push(n & 0xff);
		return this;
	}
	/** Seven bits a byte, the smallest first. Whole numbers from 0 to 2^53. */
	count(n: number): this {
		if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`not a count: ${n}`);
		let rest = n;
		while (rest > 0x7f) {
			this.#out.push((rest % 0x80) | 0x80);
			rest = Math.floor(rest / 0x80);
		}
		return this.byte(rest);
	}
	/** 0 for null, else one more than the number. */
	maybe(n: number | null): this {
		return this.count(n === null ? 0 : n + 1);
	}
	/** A whole number of either sign. */
	signed(n: number): this {
		return this.count(n < 0 ? -2 * n - 1 : 2 * n);
	}
	word(n: number): this {
		return this.byte(n >>> 24)
			.byte(n >>> 16)
			.byte(n >>> 8)
			.byte(n);
	}
	bytes(b: Uint8Array): this {
		for (const x of b) this.#out.push(x);
		return this;
	}
	done(): Uint8Array<ArrayBuffer> {
		return Uint8Array.from(this.#out);
	}
}

export class Reader {
	#at = 0;
	readonly #b: Uint8Array;
	constructor(b: Uint8Array) {
		this.#b = b;
	}
	byte(): number {
		const n = this.#b[this.#at++];
		if (n === undefined) throw new Unreadable();
		return n;
	}
	/** A count of at most `max`. */
	count(max = Number.MAX_SAFE_INTEGER): number {
		let n = 0;
		for (let scale = 1; ; scale *= 0x80) {
			const b = this.byte();
			n += (b & 0x7f) * scale;
			if (n > max) throw new Unreadable();
			if (b < 0x80) return n;
			if (scale > 2 ** 45) throw new Unreadable();
		}
	}
	maybe(max: number): number | null {
		const n = this.count(max + 1);
		return n === 0 ? null : n - 1;
	}
	signed(max: number): number {
		const n = this.count(2 * max);
		return n % 2 === 1 ? -(n + 1) / 2 : n / 2;
	}
	word(): number {
		return ((this.byte() << 24) | (this.byte() << 16) | (this.byte() << 8) | this.byte()) >>> 0;
	}
	bytes(n: number): Uint8Array<ArrayBuffer> {
		if (n > this.#b.length - this.#at) throw new Unreadable();
		this.#at += n;
		return Uint8Array.from(this.#b.subarray(this.#at - n, this.#at));
	}
	rest(): Uint8Array<ArrayBuffer> {
		return this.bytes(this.#b.length - this.#at);
	}
}

/** CRC-32 (the one of gzip): finds a link that was cut or changed by accident, and no forgery. */
export function checksum(b: Uint8Array): number {
	let crc = 0xffffffff;
	for (const x of b) {
		crc ^= x;
		for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	return ~crc >>> 0;
}

/**
 * A short reference for an id. Two ids of one plan of 1,000 tasks get the same one about once in 10,000
 * plans; whoever looks one up must take two hits for none (ask.ts, apply.ts).
 */
export const refOf = (id: string): number => checksum(new TextEncoder().encode(id));

export function toBase64Url(b: Uint8Array): string {
	let s = '';
	for (const x of b) s += String.fromCharCode(x);
	return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** Null when it is not base64url. */
export function fromBase64Url(s: string): Uint8Array<ArrayBuffer> | null {
	if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
	try {
		const raw = atob(s.replaceAll('-', '+').replaceAll('_', '/'));
		return Uint8Array.from(raw, (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}
