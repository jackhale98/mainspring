// SPDX-License-Identifier: GPL-2.0-or-later
// GitHub's statuses as StorageError kinds (errors.ts; endpoints.ts "Statuses"). The end-to-end
// mapping through the provider is in provider.test.ts; this is the table itself.
import { describe, expect, it } from 'vitest';
import { isSha, shapeFailure, statusError } from './errors';

describe('the status table (endpoints.ts)', () => {
	it.each([
		[401, 'auth'],
		[403, 'permission'],
		[404, 'not-found'],
		[410, 'not-found'],
		[409, 'not-found'],
		[422, 'server'],
		[400, 'server'],
		[418, 'server'],
	] as const)('%i is %s', (status, kind) => {
		const e = statusError('tree', status);
		expect(e.kind).toBe(kind);
		expect(e.retryAfterMs).toBeNull();
		expect(e.detail).toContain(`tree ${status}`);
	});

	it('says an empty repository in the 409 detail, and the permission a 403 needed', () => {
		expect(statusError('ref', 409).detail).toBe('github: ref 409 (empty repository)');
		const h = new Headers({ 'x-accepted-github-permissions': 'contents=write' });
		expect(statusError('createBlob', 403, h).detail).toBe(
			'github: createBlob 403 (needs contents=write)',
		);
		// Only the permission's own characters reach the detail.
		const odd = new Headers({ 'x-accepted-github-permissions': 'contents=write <script>' });
		expect(statusError('createBlob', 403, odd).detail).toBe(
			'github: createBlob 403 (needs contents=writescript)',
		);
	});

	it('a reply that does not fit is server', () => {
		expect(shapeFailure('commit', 'a tree').error).toEqual({
			kind: 'server',
			retryAfterMs: null,
			detail: 'github: commit answered without a tree',
		});
	});

	it('knows a SHA-1 object id', () => {
		expect(isSha('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')).toBe(true);
		for (const bad of ['', 'E69DE29BB2D1D6434B8B29AE775AD8C2E48C5391', 'e69de29', 42, null]) {
			expect(isSha(bad)).toBe(false);
		}
	});
});
