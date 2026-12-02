// SPDX-License-Identifier: GPL-2.0-or-later
// @ts-check
// The secret scan (phase-4.md 10.1, T19; ADR-0020 #9): fails when a file of the repository or of
// the built site holds something shaped like a credential. Tokens live only in the browser's
// IndexedDB (10.1); the GitHub App's client id is public and its secret lives only in the relay's
// environment, so a match here is a leak or a fixture that needs an allowlist entry.
//
// What it looks for (`PATTERNS`): GitHub tokens by their documented prefixes and lengths (classic
// and fine-grained personal tokens, OAuth, user-to-server, server-to-server and refresh tokens),
// private-key blocks, and the common cloud and service key shapes (AWS, Google, Slack, Stripe, npm,
// Azure storage, OpenAI, Anthropic). Shapes, not prefixes alone, so prose about `ghp_` does not
// match. Every file is read as bytes (Latin-1), so the strings inside ruby.wasm count too, and a
// `.gz` file is read after gunzip (the engine assets, the pinned interpreter).
//
// What it reads: `--repo` the repository's files as git lists them (tracked, plus untracked files
// that are not ignored), and `--dist <dir>` every file of a build. A hit is printed with its file,
// line and pattern, and only the first characters of the match.
//
// The allowlist (`ALLOW`) names each file, or a match inside a file, that may hold a credential
// shape, each with its reason. An entry that matches nothing fails the scan too, so the list
// cannot keep entries for fixtures that have gone.
//
//   node scripts/ci/secret-scan.mjs --repo
//   node scripts/ci/secret-scan.mjs --dist dist
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { listFiles } from '../astro-sw.mjs';

/** @typedef {{ id: string, re: RegExp }} Pattern */
/** @typedef {{ file: string, line: number, pattern: string, match: string }} Hit */
/**
 * A file, or one exact match inside it, that may hold a credential shape.
 * @typedef {{ file: string, match?: string, reason: string }} Allow
 */

/**
 * The credential shapes. Each is global; the look-arounds keep a longer run of letters or digits from
 * matching, but not `_` or `-`, so `GH_TOKEN_ghp_…` and `ghp_…_x` are still found (T19 review).
 */
export const PATTERNS = /** @type {const} */ ([
	{
		id: 'github-token',
		re: /(?<![A-Za-z0-9])(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}(?![A-Za-z0-9])/g,
	},
	{
		id: 'github-fine-grained-token',
		re: /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}(?![A-Za-z0-9])/g,
	},
	{
		id: 'private-key',
		re: /-----BEGIN (?:RSA |DSA |EC |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g,
	},
	{ id: 'aws-access-key-id', re: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g },
	{
		id: 'aws-secret-access-key',
		re: /(?<![A-Za-z0-9])aws_?secret_?access_?key(?![A-Za-z0-9])["']?\s*[:=]\s*["']?[A-Za-z0-9/+=]{40}(?![A-Za-z0-9])/gi,
	},
	{ id: 'google-api-key', re: /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g },
	{
		id: 'google-oauth-client-secret',
		re: /(?<![A-Za-z0-9])GOCSPX-[A-Za-z0-9_-]{28}(?![A-Za-z0-9_-])/g,
	},
	{ id: 'slack-token', re: /(?<![A-Za-z0-9])xox[abposr]-[0-9A-Za-z]{10,}-[0-9A-Za-z-]{10,}/g },
	{
		id: 'slack-webhook',
		re: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{24}/g,
	},
	{ id: 'stripe-live-key', re: /(?<![A-Za-z0-9])(?:sk|rk)_live_[0-9A-Za-z]{24,}(?![A-Za-z0-9])/g },
	{ id: 'npm-token', re: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/g },
	{ id: 'azure-storage-key', re: /(?<![A-Za-z0-9])AccountKey=[A-Za-z0-9+/]{86}==/g },
	{
		id: 'openai-key',
		re: /(?<![A-Za-z0-9])sk-(?:proj-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/g,
	},
	{ id: 'anthropic-key', re: /(?<![A-Za-z0-9])sk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,}/g },
]);

/**
 * What may hold a credential shape, and why (module comment). Empty today, and kept so:
 * - the fake GitHub (tests/fakes/github) makes its tokens while a test runs (`ghu_` and `ghr_` from
 *   a counter, fake-github.ts `mintAppToken`); its test tokens are short names (`'me'`, `'SECRET-other'`)
 *   that look like no real token, so no file holds a token's shape;
 * - this scan's own unit test builds the credentials it plants at run time, so neither its file nor
 *   GitHub's push protection sees one.
 * A fixture that must hold a realistic shape gets an entry here, with its file, the exact match
 * where one is enough, and its reason.
 */
export const ALLOW = /** @type {readonly Allow[]} */ ([]);

/**
 * The kind of a match and its length, enough to find it, and none of the secret part: the prefix up to
 * the first `_` or `-` (`ghp_`, `sk-`), else the first four characters (T19 review).
 * @param {string} s
 */
export const redact = (s) =>
	`${/^[A-Za-z]{2,10}[_-]/.exec(s)?.[0] ?? s.slice(0, 4)}… (${s.length} characters)`;

/**
 * The credential shapes in `text`, with their 1-based line numbers.
 * @param {string} text @param {string} file the name reported
 * @returns {Hit[]}
 */
export function scanText(text, file) {
	/** @type {Hit[]} */
	const hits = [];
	for (const { id, re } of PATTERNS) {
		re.lastIndex = 0;
		for (const m of text.matchAll(re)) {
			const line = text.slice(0, m.index).split('\n').length;
			hits.push({ file, line, pattern: id, match: m[0] });
		}
	}
	return hits.sort((a, b) => a.line - b.line || a.pattern.localeCompare(b.pattern));
}

/**
 * The text a file's bytes are scanned as: Latin-1, so every byte is one character and no string
 * is lost to decoding; a gzip file is gunzipped first.
 * @param {Uint8Array} bytes
 */
export function textOf(bytes) {
	let raw = bytes;
	if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
		try {
			raw = gunzipSync(bytes);
		} catch {
			// Starts like gzip but is not: read as it is.
		}
	}
	return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('latin1');
}

/**
 * Splits `hits` into those an allowlist entry covers and those it does not, and names the entries
 * that covered nothing.
 * @param {readonly Hit[]} hits @param {readonly Allow[]} allow
 */
export function applyAllowlist(hits, allow) {
	const used = new Set();
	/** @type {Hit[]} */
	const failing = [];
	for (const h of hits) {
		const entry = allow.find(
			(a) => a.file === h.file && (a.match === undefined || a.match === h.match),
		);
		if (entry) used.add(entry);
		else failing.push(h);
	}
	return { failing, unused: allow.filter((a) => !used.has(a)) };
}

/**
 * Scans `files` (paths relative to `root`).
 * @param {string} root @param {readonly string[]} files @param {readonly Allow[]} allow
 */
export function scanFiles(root, files, allow) {
	/** @type {Hit[]} */
	const hits = [];
	let bytes = 0;
	for (const rel of files) {
		const file = path.join(root, rel);
		let data;
		try {
			if (!statSync(file).isFile()) continue;
			data = readFileSync(file);
		} catch {
			continue; // a file git lists that is gone from the work tree
		}
		bytes += data.length;
		hits.push(...scanText(textOf(data), rel));
	}
	return { ...applyAllowlist(hits, allow), files: files.length, bytes };
}

/** The repository's files: tracked, and untracked ones that are not ignored. @param {string} root */
export function repoFiles(root) {
	const out = execFileSync(
		'git',
		['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
		{
			cwd: root,
			maxBuffer: 64 * 2 ** 20,
		},
	);
	return [...new Set(out.toString('utf8').split('\0').filter(Boolean))].sort();
}

/** @param {Hit} h */
const show = (h) => `${h.file}:${h.line}: ${h.pattern} (${redact(h.match)})`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { values } = parseArgs({
		options: { repo: { type: 'boolean', default: false }, dist: { type: 'string' } },
	});
	if (!values.repo && values.dist === undefined) {
		console.error('secret-scan: name --repo, --dist <dir>, or both');
		process.exit(2);
	}
	const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
	let failed = false;
	/** @type {[string, string, string[], readonly Allow[]][]} */
	const runs = [];
	if (values.repo) runs.push(['the repository', root, repoFiles(root), ALLOW]);
	if (values.dist !== undefined) {
		const dir = path.resolve(values.dist);
		runs.push([values.dist, dir, listFiles(dir), []]);
	}
	for (const [name, dir, files, allow] of runs) {
		const r = scanFiles(dir, files, allow);
		const mb = (r.bytes / 1e6).toFixed(1);
		if (r.failing.length > 0) {
			failed = true;
			console.error(
				`secret-scan: ${r.failing.length} credential-shaped string(s) in ${name}:\n  ` +
					r.failing.map(show).join('\n  '),
			);
		}
		if (r.unused.length > 0) {
			failed = true;
			console.error(
				`secret-scan: allowlist entries that match nothing in ${name}:\n  ` +
					r.unused.map((a) => `${a.file}${a.match ? ` (${redact(a.match)})` : ''}`).join('\n  '),
			);
		}
		if (r.failing.length === 0 && r.unused.length === 0) {
			console.log(`secret-scan: ${name}: ${r.files} files, ${mb} MB, nothing credential-shaped`);
		}
	}
	process.exit(failed ? 1 : 0);
}
