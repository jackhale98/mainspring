// SPDX-License-Identifier: GPL-2.0-or-later
// The `_headers` file of a static host (scripts/headers-file.mjs; phase-4 T19): written by the
// build, read by the CSP check, applied by serve-pages --headers as Cloudflare applies it.
import { describe, expect, it } from 'vitest';
import {
	formatHeaders,
	headersFor,
	MAX_LINE,
	parseHeaders,
	patternMatches,
	type HeaderRule,
} from '../../scripts/headers-file.mjs';

const rules: HeaderRule[] = [
	{ pattern: '/*', attach: [['X-Frame-Options', 'DENY']], detach: [] },
	{
		pattern: '/app/*',
		attach: [
			['Cache-Control', 'no-cache'],
			['X-Frame-Options', 'SAMEORIGIN'],
		],
		detach: [],
	},
	{ pattern: '/app/:file.json', attach: [], detach: ['Cache-Control'] },
];

describe('formatHeaders and parseHeaders', () => {
	it('round-trips rules, with comments above them', () => {
		const text = formatHeaders(rules, ['Made by a test.', '']);
		expect(text.split('\n').slice(0, 4)).toEqual([
			'# Made by a test.',
			'#',
			'/*',
			'  X-Frame-Options: DENY',
		]);
		expect(text).toContain('/app/:file.json\n  ! Cache-Control\n');
		expect(parseHeaders(text)).toEqual(rules);
	});

	it('refuses a header line longer than Cloudflare reads, a line break and a pattern that is not a path', () => {
		const long: HeaderRule = {
			pattern: '/*',
			attach: [['X-Long', 'x'.repeat(MAX_LINE)]],
			detach: [],
		};
		expect(() => formatHeaders([long])).toThrow(/over 2000/);
		const broken: HeaderRule = { pattern: '/*', attach: [['X-Broken', 'a\nb']], detach: [] };
		expect(() => formatHeaders([broken])).toThrow(/line break/);
		expect(() => formatHeaders([{ pattern: 'app/*', attach: [], detach: [] }])).toThrow(
			/not a path/,
		);
	});

	it('reads CRLF files and refuses a header with no pattern above it or a line it cannot read', () => {
		expect(parseHeaders('/a\r\n  X-A: 1\r\n')).toEqual([
			{ pattern: '/a', attach: [['X-A', '1']], detach: [] },
		]);
		expect(() => parseHeaders('  X-A: 1\n')).toThrow(/before any URL pattern/);
		expect(() => parseHeaders('/a\n  not a header\n')).toThrow(/line 2/);
	});
});

describe('patternMatches', () => {
	it('reads * as any run of characters and :name as one segment', () => {
		expect(patternMatches('/*', '/')).toBe(true);
		expect(patternMatches('/*', '/_astro/worker-x.js')).toBe(true);
		expect(patternMatches('/mainspring/*', '/mainspring/app/')).toBe(true);
		expect(patternMatches('/mainspring/*', '/other/app/')).toBe(false);
		expect(patternMatches('/app/:file.json', '/app/a.json')).toBe(true);
		expect(patternMatches('/app/:file.json', '/app/a/b.json')).toBe(false);
		expect(patternMatches('/a.b', '/aXb')).toBe(false);
		expect(patternMatches('/*/x/*', '/a/x/b')).toBe(false);
		expect(patternMatches('https://example.org/*', '/a')).toBe(false);
	});
});

describe('headersFor', () => {
	it('applies every matching rule in order, joins a second value and detaches with !', () => {
		const flat = (p: string) =>
			Object.fromEntries([...headersFor(rules, p).values()].map((h) => [h.name, h.value]));
		expect(flat('/')).toEqual({ 'X-Frame-Options': 'DENY' });
		expect(flat('/app/')).toEqual({
			'X-Frame-Options': 'DENY, SAMEORIGIN',
			'Cache-Control': 'no-cache',
		});
		expect(flat('/app/data.json')).toEqual({ 'X-Frame-Options': 'DENY, SAMEORIGIN' });
	});
});
