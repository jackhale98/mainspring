// SPDX-License-Identifier: GPL-2.0-or-later
// @ts-check
// Checks the content security policy of a built site (phase-4 T19, ADR-0020; scripts/astro-csp.mjs
// writes it). Fails unless:
//
// - every page carries exactly one `<meta http-equiv="Content-Security-Policy">`, right after its
//   `<meta charset>` and before anything else, and `<meta name="referrer" content="no-referrer">`;
// - that policy is exactly the intended one (astro-csp.mjs `directives`), with the hashes of the
//   page's own inline scripts, hashed here again from the built bytes: every inline script is
//   listed, and no hash is listed for a script the page does not have;
// - nothing else inline would need 'unsafe-inline' for scripts: no event-handler attribute
//   (`onclick=` and the like) and no `javascript:` URL;
// - `_headers` has one rule, for every path under the base, with the same policy as a header
//   (every page's hashes, plus `frame-ancestors 'none'`) and the other security headers.
//
// - `connect-src` names no origin but the site, GitHub's API and the relay the build's environment
//   configures (astro-csp.mjs `relayOriginFrom`, read the way the build reads it), so an origin
//   slipped into the policy fails (T19 review).
//
// Inline styles are counted, not failed: the policy allows them ('unsafe-inline' in style-src).
//
//   node scripts/ci/csp-check.mjs [dist]
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	HEADERS_FILE,
	PERMISSIONS_POLICY,
	directives,
	parsePolicy,
	relayOriginFrom,
	rawTextElements,
	scriptHash,
	startTags,
} from '../astro-csp.mjs';
import { listFiles } from '../astro-sw.mjs';
import { headersFor, parseHeaders } from '../headers-file.mjs';

/** Directives a `<meta>` policy cannot carry: a browser ignores them there, with a console error. */
const HEADER_ONLY = ['frame-ancestors', 'report-uri', 'report-to', 'sandbox'];
/** Attributes whose value a browser may run as a `javascript:` URL. */
const URL_ATTRS = ['href', 'src', 'action', 'formaction', 'xlink:href', 'data'];

/** @param {Map<string, string[]>} a @param {Map<string, string[]>} b */
function samePolicy(a, b) {
	if (a.size !== b.size) return false;
	for (const [name, sources] of a) {
		const other = b.get(name);
		if (!other) return false;
		const x = [...sources].sort();
		const y = [...other].sort();
		if (x.length !== y.length || x.some((s, i) => s !== y[i])) return false;
	}
	return true;
}

/** @param {Map<string, string[]>} p */
const show = (p) => [...p].map(([n, s]) => `${n} ${s.join(' ')}`).join('; ');

/**
 * What is wrong with one built page (empty when nothing), and what it holds inline.
 * @param {string} html @param {string} rel the page's path in the build, for messages
 * @param {string | null} relayOrigin the relay the build configures (`relayOriginFrom`), if any
 */
export function checkPage(html, rel, relayOrigin = null) {
	/** @type {string[]} */
	const problems = [];
	const tags = startTags(html);
	const elements = rawTextElements(html);
	const scripts = elements.filter((e) => e.tag === 'script' && e.inline);
	const hashes = scripts.map((s) => scriptHash(s.text));
	const styles = {
		elements: elements.filter((e) => e.tag === 'style').length,
		attributes: tags.filter((t) => t.attrs.has('style')).length,
	};
	const isCsp = (/** @type {{ tag: string, attrs: Map<string, string> }} */ t) =>
		t.tag === 'meta' && t.attrs.get('http-equiv')?.toLowerCase() === 'content-security-policy';
	const metas = tags.filter(isCsp);
	if (metas.length !== 1) {
		problems.push(`${rel}: ${metas.length} Content-Security-Policy meta tags, expected 1`);
		return { problems, hashes, styles, policy: null };
	}
	const at = tags.findIndex(isCsp);
	const before = tags
		.slice(0, at)
		.map((t) => (t.tag === 'meta' && t.attrs.has('charset') ? 'charset' : t.tag));
	if (before.join(' ') !== 'html head charset') {
		problems.push(
			`${rel}: the policy must follow <meta charset> at the top of <head> (after: ${before.join(', ')})`,
		);
	}
	const referrer = tags.find(
		(t) => t.tag === 'meta' && t.attrs.get('name')?.toLowerCase() === 'referrer',
	);
	if (referrer?.attrs.get('content') !== 'no-referrer') {
		problems.push(`${rel}: no <meta name="referrer" content="no-referrer">`);
	}
	const policy = parsePolicy(metas[0]?.attrs.get('content') ?? '');
	for (const d of HEADER_ONLY) {
		if (policy.has(d))
			problems.push(`${rel}: the meta policy has ${d}, which a meta tag cannot carry`);
	}
	const listed = new Set((policy.get('script-src') ?? []).filter((s) => s.startsWith("'sha")));
	for (const [i, h] of hashes.entries()) {
		if (!listed.has(h)) {
			const head = (scripts[i]?.text ?? '').trim().slice(0, 60);
			problems.push(
				`${rel}: inline script ${i + 1} (${JSON.stringify(head)}…) is not hashed (${h})`,
			);
		}
	}
	for (const h of listed) {
		if (!hashes.includes(h))
			problems.push(`${rel}: ${h} is listed for no inline script of the page`);
	}
	const want = new Map(directives({ scriptHashes: hashes, relayOrigin }));
	if (!samePolicy(policy, want)) {
		problems.push(
			`${rel}: the policy is not the intended one\n    got:  ${show(policy)}\n    want: ${show(want)}`,
		);
	}
	for (const t of tags) {
		for (const [name, value] of t.attrs) {
			if (/^on[a-z]/.test(name))
				problems.push(`${rel}: <${t.tag} ${name}=…> is an inline event handler`);
			else if (URL_ATTRS.includes(name) && /^\s*javascript:/i.test(value))
				problems.push(`${rel}: <${t.tag} ${name}="javascript:…"> is an inline script`);
		}
	}
	return { problems, hashes, styles, policy };
}

/**
 * What is wrong with the build's `_headers` (empty when nothing).
 * @param {string} text @param {string} base @param {readonly string[]} hashes every page's
 * @param {string | null} relayOrigin
 */
export function checkHeaders(text, base, hashes, relayOrigin) {
	/** @type {string[]} */
	const problems = [];
	const rules = parseHeaders(text);
	if (rules.length !== 1 || rules[0]?.pattern !== `${base}*`) {
		problems.push(
			`${HEADERS_FILE}: expected one rule, for ${base}*; got ${rules.map((r) => r.pattern).join(', ') || 'none'}`,
		);
	}
	const got = headersFor(rules, `${base}app/`);
	const csp = got.get('content-security-policy')?.value;
	if (!csp) problems.push(`${HEADERS_FILE}: no Content-Security-Policy for ${base}app/`);
	else {
		const want = new Map(directives({ scriptHashes: hashes, relayOrigin, header: true }));
		if (!samePolicy(parsePolicy(csp), want)) {
			problems.push(
				`${HEADERS_FILE}: the policy is not the pages' policy with frame-ancestors\n    got:  ${csp}\n    want: ${show(want)}`,
			);
		}
	}
	const expect = /** @type {const} */ ([
		['x-content-type-options', 'nosniff'],
		['referrer-policy', 'no-referrer'],
		['permissions-policy', PERMISSIONS_POLICY],
	]);
	for (const [name, value] of expect) {
		if (got.get(name)?.value !== value) problems.push(`${HEADERS_FILE}: ${name} is not ${value}`);
	}
	return problems;
}

/** The base path a build was made with, from its app page's manifest link (or "/"). @param {string} dir */
export function builtBase(dir) {
	const app = path.join(dir, 'app', 'index.html');
	if (!existsSync(app)) return '/';
	return /href="([^"]*)manifest\.webmanifest"/.exec(readFileSync(app, 'utf8'))?.[1] ?? '/';
}

/**
 * Checks the build in `dir` (module comment).
 * @param {string} dir
 * @param {string | null} relayOrigin the relay the build's environment configures, if any
 * @returns {{ problems: string[], lines: string[] }}
 */
export function checkBuild(dir, relayOrigin = null) {
	/** @type {string[]} */
	const problems = [];
	/** @type {string[]} */
	const lines = [];
	/** @type {Set<string>} */
	const all = new Set();
	const pages = listFiles(dir).filter((f) => f.endsWith('.html'));
	if (pages.length === 0) problems.push(`${dir}: no pages; build the site first`);
	for (const rel of pages) {
		const r = checkPage(readFileSync(path.join(dir, rel), 'utf8'), rel, relayOrigin);
		problems.push(...r.problems);
		r.hashes.forEach((h) => all.add(h));
		lines.push(
			`${rel}: ${r.hashes.length} inline script(s), all hashed; inline styles: ` +
				`${r.styles.elements} element(s), ${r.styles.attributes} attribute(s)`,
		);
	}
	const file = path.join(dir, HEADERS_FILE);
	if (!existsSync(file)) problems.push(`${HEADERS_FILE} is missing from ${dir}`);
	else {
		const base = builtBase(dir);
		problems.push(...checkHeaders(readFileSync(file, 'utf8'), base, [...all], relayOrigin));
		lines.push(
			`${HEADERS_FILE}: ${base}* with the policy of ${all.size} hash(es) and frame-ancestors`,
		);
	}
	return { problems, lines };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const dir = process.argv[2] ?? 'dist';
	// The relay as the build read it: PUBLIC_ variables from the environment and the .env files.
	const { loadEnv } = await import('vite');
	const relay = relayOriginFrom(loadEnv('production', process.cwd(), 'PUBLIC_'));
	const { problems, lines } = checkBuild(dir, relay);
	for (const l of lines) console.log(`csp-check: ${l}`);
	if (problems.length > 0) {
		console.error(`csp-check: ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
		process.exit(1);
	}
	console.log(
		`csp-check: every page of ${dir} carries the policy, with every inline script hashed`,
	);
}
