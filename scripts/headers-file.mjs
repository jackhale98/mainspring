// SPDX-License-Identifier: GPL-2.0-or-later
// @ts-check
// The `_headers` file of a static host (Cloudflare Pages and Workers static assets; phase-4.md
// 10.2, ADR-0020): written by scripts/astro-csp.mjs, read by scripts/ci/csp-check.mjs, and applied
// by scripts/serve-pages.mjs `--headers` to probe the policy as a real header. GitHub Pages
// ignores the file and serves it as a plain file.
//
// The format, as Cloudflare documents it: a line that starts at the margin is a URL pattern; each
// indented `Name: value` line under it attaches a header to matching responses, and `! Name`
// detaches one an earlier rule attached. `#` starts a comment line. In a pattern, `*` (once) matches
// any run of characters, `/` included, and `:name` matches one path segment. Every rule that
// matches applies, in file order; a header attached twice is sent once with both values joined by
// ", ". Patterns with a host (`https://…`) are not used here and never match.

/** @typedef {{ pattern: string, attach: [string, string][], detach: string[] }} HeaderRule */

/** Cloudflare's limits: header lines longer than this are rejected; so are more rules. */
export const MAX_LINE = 2000;
export const MAX_RULES = 100;

/**
 * The text of a `_headers` file.
 * @param {readonly HeaderRule[]} rules @param {readonly string[]} [comment] lines, without `#`
 */
export function formatHeaders(rules, comment = []) {
	if (rules.length > MAX_RULES)
		throw new Error(`_headers: ${rules.length} rules, at most ${MAX_RULES}`);
	const out = comment.map((c) => (c === '' ? '#' : `# ${c}`));
	for (const r of rules) {
		if (!r.pattern.startsWith('/')) throw new Error(`_headers: pattern ${r.pattern} is not a path`);
		out.push(r.pattern);
		for (const [name, value] of r.attach) {
			if (!/^[A-Za-z0-9-]+$/.test(name)) throw new Error(`_headers: bad header name ${name}`);
			if (/[\r\n]/.test(value)) throw new Error(`_headers: ${name} has a line break`);
			const line = `  ${name}: ${value}`;
			if (line.length > MAX_LINE) {
				throw new Error(`_headers: ${name} is ${line.length} characters, over ${MAX_LINE}`);
			}
			out.push(line);
		}
		for (const name of r.detach) out.push(`  ! ${name}`);
	}
	return `${out.join('\n')}\n`;
}

/**
 * The rules of a `_headers` file. Throws on a header line outside a rule or a line it cannot read.
 * @param {string} text @returns {HeaderRule[]}
 */
export function parseHeaders(text) {
	/** @type {HeaderRule[]} */
	const rules = [];
	/** @type {HeaderRule | null} */
	let rule = null;
	for (const [i, raw] of text.split(/\r?\n/).entries()) {
		const line = raw.trimEnd();
		if (line.trim() === '' || line.trim().startsWith('#')) continue;
		if (!/^\s/.test(line)) {
			rule = { pattern: line.trim(), attach: [], detach: [] };
			rules.push(rule);
			continue;
		}
		if (!rule) throw new Error(`_headers line ${i + 1}: a header before any URL pattern`);
		const body = line.trim();
		const detach = /^!\s*([A-Za-z0-9-]+)$/.exec(body);
		if (detach) {
			rule.detach.push(/** @type {string} */ (detach[1]));
			continue;
		}
		const m = /^([A-Za-z0-9-]+)\s*:\s*(.*)$/.exec(body);
		if (!m) throw new Error(`_headers line ${i + 1}: not "Name: value" or "! Name"`);
		rule.attach.push([/** @type {string} */ (m[1]), /** @type {string} */ (m[2])]);
	}
	return rules;
}

/** Whether `pattern` matches the request path `path` (module comment). @param {string} pattern @param {string} path */
export function patternMatches(pattern, path) {
	if (!pattern.startsWith('/')) return false;
	let re = '';
	let splats = 0;
	for (const part of pattern.split(/(\*|:[A-Za-z_][A-Za-z0-9_]*)/)) {
		if (part === '*') {
			if (++splats > 1) return false;
			re += '.*';
		} else if (part.startsWith(':')) re += '[^/]+';
		else re += part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	}
	return new RegExp(`^${re}$`).test(path);
}

/**
 * The headers `rules` give a response for `path`, by lower-case name (module comment: every
 * matching rule in order; a second value is joined with ", "; `!` removes).
 * @param {readonly HeaderRule[]} rules @param {string} path
 * @returns {Map<string, { name: string, value: string }>}
 */
export function headersFor(rules, path) {
	/** @type {Map<string, { name: string, value: string }>} */
	const out = new Map();
	for (const r of rules) {
		if (!patternMatches(r.pattern, path)) continue;
		for (const [name, value] of r.attach) {
			const key = name.toLowerCase();
			const had = out.get(key);
			out.set(key, { name, value: had ? `${had.value}, ${value}` : value });
		}
		for (const name of r.detach) out.delete(name.toLowerCase());
	}
	return out;
}
