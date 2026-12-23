// SPDX-License-Identifier: GPL-2.0-or-later
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checksum, fromBase64Url, Reader, refOf, toBase64Url, Unreadable, Writer } from './bytes';

describe('the bytes of a link', () => {
	it('come back as they were written', () => {
		fc.assert(
			fc.property(
				fc.nat(Number.MAX_SAFE_INTEGER),
				fc.integer({ min: -1_000_000, max: 1_000_000 }),
				fc.option(fc.nat(100), { nil: null }),
				fc.nat(0xffffffff),
				(count, signed, maybe, word) => {
					const b = new Writer().count(count).signed(signed).maybe(maybe).word(word).done();
					const r = new Reader(fromBase64Url(toBase64Url(b)) as Uint8Array);
					expect([r.count(), r.signed(1_000_000), r.maybe(100), r.word()]).toEqual([
						count,
						signed,
						maybe,
						word,
					]);
					expect(r.rest()).toHaveLength(0);
				},
			),
		);
	});

	it('are not read past their end, over a limit, or as a number without an end', () => {
		expect(() => new Reader(new Uint8Array()).byte()).toThrow(Unreadable);
		expect(() => new Reader(new Writer().count(101).done()).count(100)).toThrow(Unreadable);
		expect(() => new Reader(new Uint8Array(20).fill(0x80)).count()).toThrow(Unreadable);
		expect(() => new Writer().count(-1)).toThrow(RangeError);
		expect(fromBase64Url('a+b')).toBeNull();
	});

	it('have the checksum of gzip', () => {
		expect(checksum(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
		expect(refOf('123456789')).toBe(0xcbf43926);
		// Two ids can have the same reference: ask.ts leaves both out.
		expect(refOf('plumless')).toBe(refOf('buckeroo'));
	});
});
