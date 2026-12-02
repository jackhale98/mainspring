// SPDX-License-Identifier: GPL-2.0-or-later
// The secret scan (scripts/ci/secret-scan.mjs; phase-4.md 10.1, T19). Every credential planted
// here is made up and built while the test runs (`fake`), so no file of the repository holds one:
// neither the scan of the repository nor GitHub's push protection finds a credential in this file.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
	ALLOW,
	applyAllowlist,
	PATTERNS,
	redact,
	repoFiles,
	scanFiles,
	scanText,
	textOf,
} from '../../scripts/ci/secret-scan.mjs';

/** `n` characters cycling through `alphabet`, so a planted credential has the real shape. */
const run = (n: number, alphabet = 'Ab3dE5gH7jK9mN2pQ4sT6vW8yZ') =>
	Array.from({ length: n }, (_, i) => alphabet[i % alphabet.length]).join('');
const fake = (...parts: string[]) => parts.join('');

/** One made-up credential in each shape the scan knows, by pattern id. */
const PLANTED: Record<string, string> = {
	'github-token': fake('gh', 'p_', run(36)),
	'github-fine-grained-token': fake('github', '_pat_', run(22), '_', run(59)),
	'private-key': fake('-----BEGIN ', 'OPENSSH PRIVATE', ' KEY-----'),
	'aws-access-key-id': fake('AK', 'IA', 'Q3EXAMPLE7ZZ4K2M'),
	'aws-secret-access-key': fake('aws_secret', '_access_key = ', run(40)),
	'google-api-key': fake('AI', 'za', run(35)),
	'google-oauth-client-secret': fake('GOC', 'SPX-', run(28)),
	'slack-token': fake('xo', 'xb-', '1234567890', '-', run(24)),
	'slack-webhook': fake(
		'https://hooks.slack.com/',
		'services/T',
		'0A1B2C3D4',
		'/B',
		'5E6F7G8H9',
		'/',
		run(24),
	),
	'stripe-live-key': fake('sk', '_live_', run(24)),
	'npm-token': fake('np', 'm_', run(36)),
	'azure-storage-key': fake('Account', 'Key=', run(86), '=='),
	'openai-key': fake('sk-', 'proj-', run(24), 'T3Blbk', 'FJ', run(24)),
	'anthropic-key': fake('sk-', 'ant-', 'api03-', run(90)),
};

describe('scanText', () => {
	it('knows a planted credential of every pattern, on its line', () => {
		expect(Object.keys(PLANTED).sort()).toEqual(PATTERNS.map((p) => p.id).sort());
		const text = Object.values(PLANTED)
			.map((s) => `const x = "${s}";`)
			.join('\n');
		const hits = scanText(text, 'planted.ts');
		expect(hits.map((h) => [h.pattern, h.line])).toEqual(
			Object.keys(PLANTED).map((id, i) => [id, i + 1]),
		);
		expect(hits.map((h) => h.match)).toEqual(Object.values(PLANTED));
	});

	it.each([
		[
			'the prefixes alone, in prose',
			'Tokens start with `ghp_`, `gho_`, `ghu_`, `ghs_` or github_pat_.',
		],
		['a short test token', "gh.addToken('ghp_x', { login: 'me' })"],
		[
			'a template that makes a token while a test runs',
			'const access = `ghu_${hex(n).slice(0, 36)}`;',
		],
		['a public key and a certificate', '-----BEGIN PUBLIC KEY-----\n-----BEGIN CERTIFICATE-----'],
		[
			'a longer run of letters around a shape',
			fake('xAKIA', 'Q3EXAMPLE7ZZ4K2M'),
			fake('AI', 'za', run(40)),
		],
		['a GitHub App client id, which is public', 'PUBLIC_GITHUB_APP_CLIENT_ID=Iv1.8a61f9b3a7aba766'],
	])('does not take %s for a credential', (_, ...texts) => {
		for (const t of texts) expect(scanText(t, 'x')).toEqual([]);
	});
});

describe('textOf', () => {
	it('reads every byte, and a gzip file after gunzip', () => {
		const planted = Buffer.from(`\0\x01wasm data ${PLANTED['github-token']}\xff`, 'latin1');
		expect(scanText(textOf(planted), 'x')).toHaveLength(1);
		expect(scanText(textOf(gzipSync(planted)), 'x.gz')).toHaveLength(1);
		// Starts like gzip but is not: read as it is.
		const lookalike = Buffer.concat([Buffer.from([0x1f, 0x8b, 0]), planted]);
		expect(scanText(textOf(lookalike), 'x')).toHaveLength(1);
	});
});

describe('redact', () => {
	it('shows the kind and length only, none of the secret part', () => {
		const t = PLANTED['github-token']!;
		expect(redact(t)).toBe('ghp_… (40 characters)');
		expect(redact(PLANTED['anthropic-key']!)).toBe('sk-… (103 characters)');
		expect(redact(PLANTED['aws-access-key-id']!)).toBe('AKIA… (20 characters)');
	});
});

describe('the boundaries of a match (T19 review)', () => {
	it('finds a token joined to a name by _ or -, or followed by one', () => {
		const t = PLANTED['github-token']!;
		for (const text of [`GH_TOKEN_${t}`, `${t}_x`, `token-${t}-old`, `(${t})`]) {
			expect(scanText(text, 'x').map((h) => [h.pattern, h.match])).toEqual([['github-token', t]]);
		}
	});

	it('still ignores a longer run of letters or digits', () => {
		const t = PLANTED['github-token']!;
		expect(scanText(`x${t}`, 'x')).toEqual([]);
		expect(scanText(fake('gh', 'p_', run(256)), 'x')).toEqual([]);
	});
});

describe('applyAllowlist', () => {
	const hits = [
		{ file: 'a.txt', line: 1, pattern: 'github-token', match: 'one' },
		{ file: 'a.txt', line: 2, pattern: 'github-token', match: 'two' },
		{ file: 'b.txt', line: 1, pattern: 'npm-token', match: 'three' },
	];

	it('lets a whole file or one exact match through, and names entries that match nothing', () => {
		const exact = { file: 'a.txt', match: 'one', reason: 'test' };
		const whole = { file: 'b.txt', reason: 'test' };
		const stale = { file: 'gone.txt', reason: 'test' };
		const r = applyAllowlist(hits, [exact, whole, stale]);
		expect(r.failing.map((h) => h.match)).toEqual(['two']);
		expect(r.unused).toEqual([stale]);
	});

	it('gives every entry of the repository’s list a reason', () => {
		for (const a of ALLOW) expect(a.reason.length).toBeGreaterThan(20);
	});
});

describe('scanFiles and repoFiles', () => {
	let dir = '';
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it('finds planted credentials in a repository’s tracked and new files, never in ignored ones', () => {
		dir = mkdtempSync(path.join(tmpdir(), 'secret-scan-'));
		const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
		git('init', '-q');
		const put = (rel: string, body: string | Buffer) => {
			mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
			writeFileSync(path.join(dir, rel), body);
		};
		put('.gitignore', 'ignored/\n');
		put('src/config.ts', `export const token = '${PLANTED['github-token']}';\n`);
		git('add', '.');
		put('notes/new.md', `a key:\n${PLANTED['private-key']}\n`);
		put('engine/asset.json.gz', gzipSync(`{"k":"${PLANTED['npm-token']}"}`));
		put('ignored/cache.txt', PLANTED['aws-access-key-id']!);
		const files = repoFiles(dir);
		expect(files).toEqual(['.gitignore', 'engine/asset.json.gz', 'notes/new.md', 'src/config.ts']);
		const r = scanFiles(dir, files, []);
		expect(r.failing.map((h) => `${h.file}:${h.line} ${h.pattern}`)).toEqual([
			'engine/asset.json.gz:1 npm-token',
			'notes/new.md:2 private-key',
			'src/config.ts:1 github-token',
		]);
		const allowed = scanFiles(dir, files, [
			{ file: 'notes/new.md', reason: 'a planted key for this test' },
		]);
		expect(allowed.failing).toHaveLength(2);
		expect(allowed.unused).toEqual([]);
	});
});
