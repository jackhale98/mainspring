// SPDX-License-Identifier: GPL-2.0-or-later
// Bytes to and from GitHub (bytes.ts; endpoints.ts "Bytes"): base64 both ways for every byte
// string, GitHub's line-broken form included, and git's blob id equal to the fake's (which git.test.ts
// checks against real git). Property runs take FC_SEED.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { base64Lines, blobSha } from '../../../../tests/fakes/github';
import { base64ToBytes, bytesToBase64, gitBlobSha } from './bytes';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };

describe('base64 (endpoints.ts, Bytes)', () => {
	it('round-trips every byte string, also with GitHub line breaks', () => {
		fc.assert(
			fc.property(fc.uint8Array({ maxLength: 3000 }), (b) => {
				const plain = bytesToBase64(b);
				expect(plain).toBe(Buffer.from(b).toString('base64'));
				expect([...base64ToBytes(plain)!]).toEqual([...b]);
				expect([...base64ToBytes(base64Lines(b))!]).toEqual([...b]);
				expect([...base64ToBytes(base64Lines(b).replace(/\n/g, '\r\n'))!]).toEqual([...b]);
			}),
			{ numRuns: 300, ...SEED },
		);
	});

	it('encodes a large file in chunks', () => {
		const big = new Uint8Array(200_000).map((_, i) => (i * 7) & 0xff);
		const back = base64ToBytes(bytesToBase64(big));
		// Buffer.equals: a deep equality of 200,000 elements is slow under load.
		expect(back !== null && Buffer.from(back).equals(Buffer.from(big))).toBe(true);
		expect(bytesToBase64(big)).toBe(Buffer.from(big).toString('base64'));
	});

	it('refuses what is not base64', () => {
		for (const bad of ['a', 'ab=c', '@@@@', 'abcde', 'ab==cd=='])
			expect(base64ToBytes(bad), bad).toBeNull();
		expect(base64ToBytes('')).toEqual(new Uint8Array());
	});
});

describe("git's blob id", () => {
	it('is the fake GitHub’s (and so git’s) for every byte string', async () => {
		await fc.assert(
			fc.asyncProperty(fc.uint8Array({ maxLength: 2000 }), async (b) => {
				expect(await gitBlobSha(b)).toBe(blobSha(b));
			}),
			{ numRuns: 200, ...SEED },
		);
		// `git hash-object` of an empty file and of "hello\n".
		expect(await gitBlobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
		expect(await gitBlobSha(new TextEncoder().encode('hello\n'))).toBe(
			'ce013625030ba8dba906f756967f9e9ca394464a',
		);
	});
});
