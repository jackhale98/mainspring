// SPDX-License-Identifier: GPL-2.0-or-later
// The CSP check of a built site (scripts/ci/csp-check.mjs; phase-4 T19): a build that
// scripts/astro-csp.mjs gave its policy passes, and each way a page or `_headers` can go wrong
// fails with a message that names it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPolicy, HEADERS_FILE } from '../../scripts/astro-csp.mjs';
import { checkBuild, checkPage } from '../../scripts/ci/csp-check.mjs';

const HEAD = '<!doctype html><html lang="en"><head><meta charset="utf-8">';
let dir = '';

function put(rel: string, body: string): void {
	mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
	writeFileSync(path.join(dir, rel), body);
}
const read = (rel: string) => readFileSync(path.join(dir, rel), 'utf8');
/** Changes a built page after the policy was written. */
const edit = (rel: string, f: (html: string) => string) => put(rel, f(read(rel)));
const problems = () => checkBuild(dir).problems.join('\n');

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'csp-check-'));
	put(
		'index.html',
		`${HEAD}<title>Home</title><script>theme()</script></head><body><svg><stop style="stop-color: red"/></svg></body></html>`,
	);
	put(
		'app/index.html',
		`${HEAD}<link rel="manifest" href="/mainspring/manifest.webmanifest"><script>theme()</script>` +
			'<script>island()</script><style>astro-island{display:contents}</style></head><body></body></html>',
	);
	applyPolicy(dir, '/mainspring/', null);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('checkBuild', () => {
	it('passes a build with its policy, and counts what it allows inline', () => {
		const { problems: p, lines } = checkBuild(dir);
		expect(p).toEqual([]);
		expect(lines).toEqual([
			'app/index.html: 2 inline script(s), all hashed; inline styles: 1 element(s), 0 attribute(s)',
			'index.html: 1 inline script(s), all hashed; inline styles: 0 element(s), 1 attribute(s)',
			'_headers: /mainspring/* with the policy of 2 hash(es) and frame-ancestors',
		]);
	});

	it('passes the relay the build configures, and fails any other connect-src origin', () => {
		dir = mkdtempSync(path.join(tmpdir(), 'csp-check-'));
		put('index.html', `${HEAD}</head></html>`);
		put('app/index.html', `${HEAD}</head></html>`);
		applyPolicy(dir, '/', 'https://auth.example.org');
		expect(checkBuild(dir, 'https://auth.example.org').problems).toEqual([]);
		// A build without a relay must not name one.
		expect(problems()).toMatch(/index\.html: the policy is not the intended one/);
		edit('index.html', (h) => h.replace('https://auth.example.org', 'https://other.example.org'));
		expect(checkBuild(dir, 'https://auth.example.org').problems.join('\n')).toMatch(
			/^index\.html: the policy is not the intended one/m,
		);
	});

	it('fails an origin slipped into connect-src of a build without a relay (T19 review)', () => {
		dir = mkdtempSync(path.join(tmpdir(), 'csp-check-'));
		put('index.html', `${HEAD}</head></html>`);
		applyPolicy(dir, '/', null);
		expect(problems()).toBe('');
		edit('index.html', (h) =>
			h.replace('https://api.github.com', 'https://api.github.com https://evil.example'),
		);
		edit('_headers', (h) =>
			h.replace('https://api.github.com', 'https://api.github.com https://evil.example'),
		);
		const p = problems();
		expect(p).toMatch(/index\.html: the policy is not the intended one/);
		expect(p).toMatch(/_headers/);
	});

	it('fails an inline script added after the policy was made, naming it', () => {
		edit('app/index.html', (h) => h.replace('</head>', '<script>late()</script></head>'));
		expect(problems()).toMatch(/app\/index\.html: inline script 3 \("late\(\)"…\) is not hashed/);
	});

	it('fails a hash listed for a script the page no longer has', () => {
		edit('app/index.html', (h) => h.replace('<script>island()</script>', ''));
		expect(problems()).toMatch(/is listed for no inline script of the page/);
	});

	it('fails an inline event handler and a javascript: URL', () => {
		edit('index.html', (h) =>
			h.replace(
				'<body>',
				'<body><button onclick="go()">Go</button><a href=" JavaScript:go()">x</a>',
			),
		);
		const p = problems();
		expect(p).toMatch(/<button onclick=…> is an inline event handler/);
		expect(p).toMatch(/<a href="javascript:…"> is an inline script/);
	});

	it('fails a page without the policy, with two, or with it after a script', () => {
		const built = read('index.html');
		const meta = /<meta http-equiv="Content-Security-Policy"[^>]*>/.exec(built)?.[0] ?? '';
		put('index.html', built.replace(meta, ''));
		expect(problems()).toMatch(/index\.html: 0 Content-Security-Policy meta tags, expected 1/);
		put('index.html', built.replace('<title>', `${meta}<title>`));
		expect(problems()).toMatch(/index\.html: 2 Content-Security-Policy meta tags, expected 1/);
		put('index.html', built.replace(meta, `<script>theme()</script>${meta}`));
		expect(problems()).toMatch(
			/the policy must follow <meta charset> at the top of <head> \(after: html, head, charset, script\)/,
		);
	});

	it('fails a policy that is not the intended one: unsafe-inline, a meta frame-ancestors', () => {
		edit('index.html', (h) => h.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"));
		expect(problems()).toMatch(/index\.html: the policy is not the intended one/);
		edit('app/index.html', (h) =>
			h.replace("form-action 'none'", "form-action 'none'; frame-ancestors 'none'"),
		);
		expect(problems()).toMatch(/app\/index\.html: the meta policy has frame-ancestors/);
	});

	it('fails a page without the referrer meta', () => {
		edit('index.html', (h) => h.replace('<meta name="referrer" content="no-referrer">', ''));
		expect(problems()).toMatch(/index\.html: no <meta name="referrer" content="no-referrer">/);
	});

	it('fails a missing or different _headers', () => {
		const text = read(HEADERS_FILE);
		put(HEADERS_FILE, text.replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
		expect(problems()).toMatch(
			/_headers: the policy is not the pages' policy with frame-ancestors/,
		);
		put(HEADERS_FILE, text.replace('nosniff', 'sniff'));
		expect(problems()).toMatch(/_headers: x-content-type-options is not nosniff/);
		put(HEADERS_FILE, text.replace('/mainspring/*', '/*'));
		expect(problems()).toMatch(/_headers: expected one rule, for \/mainspring\/\*; got \/\*/);
		rmSync(path.join(dir, HEADERS_FILE));
		expect(problems()).toMatch(/_headers is missing/);
	});
});

describe('checkPage', () => {
	it('reads a policy with directives in any order and sources in any order', () => {
		const html = read('index.html').replace(
			/content="([^"]*)"/,
			(_, p: string) => `content="${p.split('; ').reverse().join('; ')}"`,
		);
		expect(checkPage(html, 'index.html').problems).toEqual([]);
	});
});
