// SPDX-License-Identifier: GPL-2.0-or-later
// The content security policy written at build time (scripts/astro-csp.mjs; phase-4 T19,
// ADR-0020): the hashes of the inline scripts a page really has, the meta tags right after
// <meta charset>, the relay origin only where the build configures the device flow, and the
// `_headers` file with the same policy as a header.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	applyPolicy,
	directives,
	GITHUB_API_ORIGIN,
	HEADERS_FILE,
	inlineScripts,
	injectPolicy,
	parsePolicy,
	PERMISSIONS_POLICY,
	policyText,
	relayOriginFrom,
	scriptHash,
	startTags,
} from '../../scripts/astro-csp.mjs';
import { headersFor, parseHeaders } from '../../scripts/headers-file.mjs';
import { githubAppConfig } from '../../src/lib/storage/github/config';

describe('scriptHash', () => {
	it('is the CSP source of the UTF-8 bytes (the CSP spec’s own example)', () => {
		expect(scriptHash("alert('Hello, world.');")).toBe(
			"'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='",
		);
	});

	it('hashes the text as the HTML parser leaves it: CRLF and a lone CR are LF', () => {
		expect(scriptHash('a();\r\nb();\rc();')).toBe(scriptHash('a();\nb();\nc();'));
		expect(scriptHash('ü')).not.toBe(scriptHash('u'));
	});
});

describe('inlineScripts and startTags', () => {
	const page = [
		'<!doctype html><html><head><meta charset="utf-8">',
		'<script type="module" src="/_astro/a.js"></script>',
		'<script>one()</script>',
		'<!-- <script>commented()</script> -->',
		'<script data-x="a > b">two("</scr" + "ipt>")</script>',
		'<script>three("<!-- inside a script, not a comment -->")</script>',
		'<style>p{color:red}</style>',
		'</head><body><svg><stop style="stop-color: red"></stop></svg>',
		'<a title="x > y" href="/app/">Open</a></body></html>',
	].join('\n');

	it('lists the scripts without src, in order: none inside a comment, a comment inside one kept', () => {
		expect(inlineScripts(page)).toEqual([
			'one()',
			'two("</scr" + "ipt>")',
			'three("<!-- inside a script, not a comment -->")',
		]);
	});

	it('reads start tags outside script and style bodies, with quoted values that hold ">"', () => {
		const a = startTags(page).find((t) => t.tag === 'a');
		expect(a?.attrs.get('title')).toBe('x > y');
		expect(a?.attrs.get('href')).toBe('/app/');
		expect(startTags(page).filter((t) => t.attrs.has('style'))).toHaveLength(1);
	});
});

describe('directives and policyText', () => {
	it('is the policy of phase-4.md 10.2 as measured by T19, with the hashes sorted', () => {
		const text = policyText(
			directives({ scriptHashes: ["'sha256-b'", "'sha256-a'", "'sha256-a'"] }),
		);
		expect(text).toBe(
			"default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-a' 'sha256-b'; " +
				"worker-src 'self'; connect-src 'self' https://api.github.com; img-src 'self' data:; " +
				"style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'; " +
				"form-action 'none'",
		);
	});

	it('adds the relay origin to connect-src, and frame-ancestors only to the header form', () => {
		const meta = parsePolicy(
			policyText(directives({ scriptHashes: [], relayOrigin: 'https://auth.example.org' })),
		);
		expect(meta.get('connect-src')).toEqual([
			"'self'",
			GITHUB_API_ORIGIN,
			'https://auth.example.org',
		]);
		expect(meta.has('frame-ancestors')).toBe(false);
		const header = parsePolicy(policyText(directives({ scriptHashes: [], header: true })));
		expect(header.get('frame-ancestors')).toEqual(["'none'"]);
	});

	it('never allows inline script, eval or another host for scripts', () => {
		const script = parsePolicy(policyText(directives({ scriptHashes: ["'sha256-a'"] }))).get(
			'script-src',
		);
		expect(script).not.toContain("'unsafe-inline'");
		expect(script).not.toContain("'unsafe-eval'");
		expect(script?.every((s) => s.startsWith("'"))).toBe(true);
	});
});

describe('relayOriginFrom', () => {
	const cases: Record<string, string | undefined>[] = [
		{},
		{ PUBLIC_GITHUB_RELAY_ORIGIN: 'https://auth.example.org' },
		{
			PUBLIC_GITHUB_RELAY_ORIGIN: 'https://auth.example.org',
			PUBLIC_GITHUB_APP_CLIENT_ID: 'Iv1.abc',
		},
		{
			PUBLIC_GITHUB_RELAY_ORIGIN: 'https://auth.example.org/',
			PUBLIC_GITHUB_APP_CLIENT_ID: 'Iv1.abc',
		},
		{
			PUBLIC_GITHUB_RELAY_ORIGIN: 'http://auth.example.org',
			PUBLIC_GITHUB_APP_CLIENT_ID: 'Iv1.abc',
		},
		{
			PUBLIC_GITHUB_RELAY_ORIGIN: 'https://u:p@auth.example.org',
			PUBLIC_GITHUB_APP_CLIENT_ID: 'Iv1.abc',
		},
		{ PUBLIC_GITHUB_RELAY_ORIGIN: 'https://auth.example.org', PUBLIC_GITHUB_APP_CLIENT_ID: 'a b' },
		{
			PUBLIC_GITHUB_RELAY_ORIGIN: 'https://auth.example.org:8443',
			PUBLIC_GITHUB_APP_CLIENT_ID: 'x',
		},
		{ PUBLIC_GITHUB_RELAY_ORIGIN: 'not a url', PUBLIC_GITHUB_APP_CLIENT_ID: 'x' },
	];

	it.each(cases)('names the relay exactly when the app would use it (%o)', (env) => {
		expect(relayOriginFrom(env)).toBe(githubAppConfig(env)?.relayOrigin ?? null);
	});
});

describe('injectPolicy', () => {
	const policy = "default-src 'self'";

	it('puts the policy and the referrer meta right after <meta charset>', () => {
		const out = injectPolicy(
			'<html><head><meta charset="utf-8"><title>x</title><script>a()</script>',
			policy,
		);
		expect(out).toBe(
			'<html><head><meta charset="utf-8">' +
				`<meta http-equiv="Content-Security-Policy" content="${policy}">` +
				'<meta name="referrer" content="no-referrer"><title>x</title><script>a()</script>',
		);
	});

	it('refuses a page without <meta charset>, a second policy and a second referrer meta', () => {
		expect(() => injectPolicy('<html><head><title>x</title>', policy)).toThrow(/charset/);
		const once = injectPolicy('<head><meta charset="utf-8">', policy);
		expect(() => injectPolicy(once, policy)).toThrow(/already has a policy/);
		expect(() =>
			injectPolicy('<head><meta charset="utf-8"><meta name="referrer" content="origin">', policy),
		).toThrow(/referrer/);
	});

	it('refuses a policy with a character HTML would read', () => {
		expect(() => injectPolicy('<head><meta charset="utf-8">', 'default-src "self"')).toThrow(
			/character/,
		);
	});
});

describe('applyPolicy', () => {
	let dir = '';
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	function site(files: Record<string, string>): void {
		dir = mkdtempSync(path.join(tmpdir(), 'astro-csp-'));
		for (const [rel, body] of Object.entries(files)) {
			mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
			writeFileSync(path.join(dir, rel), body);
		}
	}
	const head = '<!doctype html><html><head><meta charset="utf-8">';

	it.each(['/', '/mainspring/'])(
		'gives each page its own hashes, and _headers every page’s under %s',
		(base) => {
			site({
				'index.html': `${head}<script>theme()</script></head></html>`,
				'app/index.html': `${head}<script>theme()</script><script>island()</script></head></html>`,
				'_astro/a.js': 'export {}',
			});
			const before = readFileSync(path.join(dir, 'index.html'), 'utf8');
			const { pages } = applyPolicy(dir, base, null);
			expect(pages.map((p) => [p.rel, p.scripts])).toEqual([
				['app/index.html', 2],
				['index.html', 1],
			]);
			const home = pages.find((p) => p.rel === 'index.html');
			expect(home?.bytes).toBe(readFileSync(path.join(dir, 'index.html')).length - before.length);
			expect(home?.gzip).toBeGreaterThan(0);
			const metaOf = (rel: string) => {
				const t = startTags(readFileSync(path.join(dir, rel), 'utf8')).find(
					(x) => x.attrs.get('http-equiv') === 'Content-Security-Policy',
				);
				return parsePolicy(t?.attrs.get('content') ?? '');
			};
			const theme = scriptHash('theme()');
			const island = scriptHash('island()');
			expect(metaOf('index.html').get('script-src')).toEqual([
				"'self'",
				"'wasm-unsafe-eval'",
				theme,
			]);
			expect(metaOf('app/index.html').get('script-src')).toEqual([
				"'self'",
				"'wasm-unsafe-eval'",
				...[island, theme].sort(),
			]);
			const rules = parseHeaders(readFileSync(path.join(dir, HEADERS_FILE), 'utf8'));
			expect(rules.map((r) => r.pattern)).toEqual([`${base}*`]);
			const h = headersFor(rules, `${base}_astro/worker-x.js`);
			expect(h.get('content-security-policy')?.value).toBe(
				policyText(directives({ scriptHashes: [theme, island], header: true })),
			);
			expect(h.get('x-content-type-options')?.value).toBe('nosniff');
			expect(h.get('referrer-policy')?.value).toBe('no-referrer');
			expect(h.get('permissions-policy')?.value).toBe(PERMISSIONS_POLICY);
			expect(headersFor(rules, '/elsewhere/').size).toBe(base === '/' ? 4 : 0);
		},
	);

	it('fails the build on a page it cannot give a policy', () => {
		site({ 'index.html': '<html><head><title>no charset</title></head></html>' });
		expect(() => applyPolicy(dir, '/', null)).toThrow(/charset/);
	});
});
