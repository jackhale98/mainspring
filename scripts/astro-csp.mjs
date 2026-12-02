// SPDX-License-Identifier: GPL-2.0-or-later
// @ts-check
// Astro integration for the content security policy (phase-4.md 10.2, T19; ADR-0020 #3 and its
// amendment of 2026-12-02). After each build it reads every built page, hashes the inline scripts
// the page really has, and writes the policy where it will be read:
//
// - **Every page** gets `<meta http-equiv="Content-Security-Policy">` with its own scripts' hashes,
//   and `<meta name="referrer" content="no-referrer">`, right after `<meta charset>`, so the policy
//   covers everything after it. GitHub Pages, the staging site for now (section 20), cannot send
//   headers; this is how the policy reaches it. A meta policy cannot carry `frame-ancestors`.
// - **`<out>/_headers`** carries the same policy for every path under the base, with every page's
//   hashes and `frame-ancestors 'none'`, plus `X-Content-Type-Options`, `Referrer-Policy` and
//   `Permissions-Policy`, for a host that applies the file (Cloudflare). It is generated, not kept
//   in public/, because the hashes come from the build.
//
// The hashes come from the built bytes, so they cannot drift from the scripts; scripts/ci/csp-check.mjs
// checks the result independently. The sign-in relay's origin joins `connect-src` only when the
// build configures the device flow (`PUBLIC_GITHUB_RELAY_ORIGIN` and `PUBLIC_GITHUB_APP_CLIENT_ID`,
// read as the app reads them: src/lib/storage/github/config.ts).
//
// List it after buildId() and before serviceWorker(): the service worker's precache list holds each
// page's SHA-256, so the pages must have their policy before it is made.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { formatHeaders } from './headers-file.mjs';
import { listFiles } from './astro-sw.mjs';

/** @typedef {import('./headers-file.mjs').HeaderRule} HeaderRule */
/** @typedef {[name: string, sources: string[]]} Directive */

/** The only host besides the site that a token is sent to (phase-4.md 10.1; storage/net.ts). */
export const GITHUB_API_ORIGIN = 'https://api.github.com';
/** The name of the generated headers file, at the top of the build. */
export const HEADERS_FILE = '_headers';

/**
 * The policy's directives, in order (ADR-0020, amendment 2026-12-02, says why each is there).
 * `header`: the header form, which adds `frame-ancestors` (a meta policy cannot carry it).
 * @param {{ scriptHashes: readonly string[], relayOrigin?: string | null, header?: boolean }} o
 * @returns {Directive[]}
 */
export function directives({ scriptHashes, relayOrigin = null, header = false }) {
	return [
		['default-src', ["'self'"]],
		['script-src', ["'self'", "'wasm-unsafe-eval'", ...[...new Set(scriptHashes)].sort()]],
		['worker-src', ["'self'"]],
		['connect-src', ["'self'", GITHUB_API_ORIGIN, ...(relayOrigin ? [relayOrigin] : [])]],
		['img-src', ["'self'", 'data:']],
		['style-src', ["'self'", "'unsafe-inline'"]],
		['font-src', ["'self'"]],
		['object-src', ["'none'"]],
		['base-uri', ["'none'"]],
		['form-action', ["'none'"]],
		...(header ? /** @type {Directive[]} */ ([['frame-ancestors', ["'none'"]]]) : []),
	];
}

/** The policy text of `dirs`. @param {readonly Directive[]} dirs */
export function policyText(dirs) {
	return dirs.map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ');
}

/**
 * A policy text's directives by name, as a browser reads them: the first of a name counts.
 * @param {string} text @returns {Map<string, string[]>}
 */
export function parsePolicy(text) {
	/** @type {Map<string, string[]>} */
	const out = new Map();
	for (const part of text.split(';')) {
		const [name, ...sources] = part.trim().split(/\s+/);
		if (!name) continue;
		if (!out.has(name.toLowerCase())) out.set(name.toLowerCase(), sources);
	}
	return out;
}

/**
 * The CSP source of an inline script's text: `'sha256-…'` of its UTF-8 bytes, after the line-end
 * normalisation every HTML parser applies (CRLF and a lone CR become LF).
 * @param {string} text
 */
export function scriptHash(text) {
	const normal = text.replace(/\r\n?/g, '\n');
	return `'sha256-${createHash('sha256').update(normal, 'utf8').digest('base64')}'`;
}

/** An attribute list: `name="v"`, `name='v'`, `name=v` or `name`. Values may hold `>`. */
const ATTRS = `((?:[^>"']|"[^"]*"|'[^']*')*)`;
/**
 * A comment, or a script or style element with its raw text, whichever starts first: so a comment
 * inside a script stays part of its text, and a script inside a comment is no script.
 */
const RAW_TEXT = new RegExp(
	`<!--[\\s\\S]*?-->|<(script|style)\\b${ATTRS}>([\\s\\S]*?)<\\/\\1\\s*>`,
	'gi',
);
const START_TAG = new RegExp(`<([a-zA-Z][^\\s/>]*)${ATTRS}>`, 'g');
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** The attributes of a start tag's attribute text, by lower-case name. @param {string} text */
export function attributes(text) {
	/** @type {Map<string, string>} */
	const out = new Map();
	for (const m of text.matchAll(ATTR)) {
		const name = /** @type {string} */ (m[1]).toLowerCase();
		if (!out.has(name)) out.set(name, m[2] ?? m[3] ?? m[4] ?? '');
	}
	return out;
}

/**
 * The script and style elements of a page, in order: `inline` when a script has no `src` (a
 * style element is always inline), with its attributes and text.
 * @param {string} html
 * @returns {{ tag: 'script' | 'style', inline: boolean, attrs: Map<string, string>, text: string }[]}
 */
export function rawTextElements(html) {
	return [...html.matchAll(RAW_TEXT)]
		.filter((m) => m[1] !== undefined)
		.map((m) => {
			const tag = /** @type {'script' | 'style'} */ (/** @type {string} */ (m[1]).toLowerCase());
			const attrs = attributes(m[2] ?? '');
			return { tag, inline: tag === 'style' || !attrs.has('src'), attrs, text: m[3] ?? '' };
		});
}

/** The texts of a page's inline scripts, in order. @param {string} html */
export const inlineScripts = (html) =>
	rawTextElements(html)
		.filter((e) => e.tag === 'script' && e.inline)
		.map((e) => e.text);

/**
 * The start tags of a page outside comments and script and style bodies, with their attributes.
 * @param {string} html @returns {{ tag: string, attrs: Map<string, string> }[]}
 */
export function startTags(html) {
	const markup = html.replace(RAW_TEXT, (_, tag, attrs) => (tag ? `<${tag}${attrs}>` : ''));
	return [...markup.matchAll(START_TAG)].map((m) => ({
		tag: /** @type {string} */ (m[1]).toLowerCase(),
		attrs: attributes(m[2] ?? ''),
	}));
}

/** The `<meta charset>` a page must start its head with. */
const CHARSET = /<meta\s+charset=["']?utf-8["']?\s*\/?>/i;
const REFERRER_META = '<meta name="referrer" content="no-referrer">';

/** The meta tags this integration puts in a page. @param {string} policy */
export function metaTags(policy) {
	if (/["<>&]/.test(policy))
		throw new Error(`astro-csp: the policy has a character HTML would read: ${policy}`);
	return `<meta http-equiv="Content-Security-Policy" content="${policy}">${REFERRER_META}`;
}

/**
 * `html` with `metaTags(policy)` right after its `<meta charset>`. Throws when the page has no
 * charset meta, or already has a policy or a referrer meta.
 * @param {string} html @param {string} policy
 */
export function injectPolicy(html, policy) {
	for (const t of startTags(html)) {
		if (t.tag !== 'meta') continue;
		if (t.attrs.get('http-equiv')?.toLowerCase() === 'content-security-policy')
			throw new Error('astro-csp: the page already has a policy');
		if (t.attrs.get('name')?.toLowerCase() === 'referrer')
			throw new Error('astro-csp: the page already has a referrer meta');
	}
	const m = CHARSET.exec(html);
	if (!m) throw new Error('astro-csp: the page has no <meta charset="utf-8">');
	const at = m.index + m[0].length;
	return html.slice(0, at) + metaTags(policy) + html.slice(at);
}

/** A client id the relay accepts, as src/lib/storage/github/config.ts reads it. */
const CLIENT_ID = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * The sign-in relay's origin when the build configures the device flow, else null: the same rule as
 * `githubAppConfig` (src/lib/storage/github/config.ts) and `isRelayOrigin` (src/lib/storage/net.ts).
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function relayOriginFrom(env) {
	const origin = env['PUBLIC_GITHUB_RELAY_ORIGIN'];
	const clientId = env['PUBLIC_GITHUB_APP_CLIENT_ID'];
	if (typeof origin !== 'string' || typeof clientId !== 'string' || !CLIENT_ID.test(clientId))
		return null;
	try {
		const u = new URL(origin);
		const ok =
			u.protocol === 'https:' && u.origin === origin && u.username === '' && u.password === '';
		return ok ? origin : null;
	} catch {
		return null;
	}
}

/**
 * The features the app never uses, denied to the page and anything it could frame. Clipboard
 * writes, the share sheet and fullscreen keep their default (this origin only). Only names that
 * every Chromium in use knows: an unknown one is a console error.
 */
export const PERMISSIONS_POLICY = [
	'accelerometer',
	'autoplay',
	'camera',
	'display-capture',
	'geolocation',
	'gyroscope',
	'hid',
	'magnetometer',
	'microphone',
	'midi',
	'payment',
	'publickey-credentials-get',
	'screen-wake-lock',
	'serial',
	'usb',
	'xr-spatial-tracking',
]
	.map((f) => `${f}=()`)
	.join(', ');

/**
 * The `_headers` rule for every path under `base`: the policy as a header, and the other headers
 * of phase-4.md 10.2. No COOP or COEP: nothing uses SharedArrayBuffer (ruby.wasm runs on one thread).
 * @param {string} base @param {string} headerPolicy
 * @returns {HeaderRule[]}
 */
export function headerRules(base, headerPolicy) {
	return [
		{
			pattern: `${base}*`,
			attach: [
				['Content-Security-Policy', headerPolicy],
				['X-Content-Type-Options', 'nosniff'],
				['Referrer-Policy', 'no-referrer'],
				['Permissions-Policy', PERMISSIONS_POLICY],
			],
			detach: [],
		},
	];
}

export const HEADERS_COMMENT = [
	'Generated by scripts/astro-csp.mjs at build time (phase-4 T19, ADR-0020): do not edit.',
	'A host that applies _headers (Cloudflare) sends these; GitHub Pages cannot, and the pages',
	'carry the same policy in a <meta> tag instead (without frame-ancestors).',
];

/**
 * Puts the policy in every page of the build in `dir` and writes its `_headers` (module comment).
 * @param {string} dir @param {string} base @param {string | null} relayOrigin
 * Each page's `bytes` and `gzip` are what its meta tags add to it.
 * @returns {{ pages: { rel: string, scripts: number, bytes: number, gzip: number }[], headers: string }}
 */
export function applyPolicy(dir, base, relayOrigin) {
	/** @type {Set<string>} */
	const all = new Set();
	const pages = [];
	for (const rel of listFiles(dir).filter((f) => f.endsWith('.html'))) {
		const file = path.join(dir, rel);
		const html = readFileSync(file, 'utf8');
		const hashes = inlineScripts(html).map(scriptHash);
		hashes.forEach((h) => all.add(h));
		const policy = policyText(directives({ scriptHashes: hashes, relayOrigin }));
		const out = injectPolicy(html, policy);
		writeFileSync(file, out);
		pages.push({
			rel,
			scripts: hashes.length,
			bytes: Buffer.byteLength(out) - Buffer.byteLength(html),
			gzip: gzipSync(out).length - gzipSync(html).length,
		});
	}
	const header = policyText(directives({ scriptHashes: [...all], relayOrigin, header: true }));
	const headers = formatHeaders(headerRules(base, header), HEADERS_COMMENT);
	writeFileSync(path.join(dir, HEADERS_FILE), headers);
	return { pages, headers };
}

/** @returns {import('astro').AstroIntegration} */
export function csp() {
	let base = '/';
	let root = process.cwd();
	return {
		name: 'mainspring-csp',
		hooks: {
			'astro:config:done': ({ config }) => {
				base = config.base.endsWith('/') ? config.base : `${config.base}/`;
				root = fileURLToPath(config.root);
			},
			'astro:build:done': async ({ dir, logger }) => {
				const out = fileURLToPath(dir);
				// The PUBLIC_ values the app is built with: .env files under the root, then the environment.
				const { loadEnv } = await import('vite');
				const relay = relayOriginFrom(loadEnv('production', root, 'PUBLIC_'));
				const { pages } = applyPolicy(out, base, relay);
				const app = pages.find((p) => p.rel === 'app/index.html');
				logger.info(
					`policy in ${pages.length} page(s), ${pages.reduce((n, p) => n + p.scripts, 0)} inline ` +
						`script(s) hashed; ${HEADERS_FILE} written; connect-src relay: ${relay ?? 'none'}` +
						(app ? `; the app page grows by ${app.bytes} bytes (${app.gzip} gzip)` : ''),
				);
			},
		},
	};
}
