// SPDX-License-Identifier: GPL-2.0-or-later
// Refreshes tests/fakes/github/openapi-subset.json: the part of GitHub's REST API description that
// the GitHub provider uses (phase-4.md 13.3, T9). Dev-only; never run in CI and never shipped.
//
//   node scripts/dev/refresh-github-openapi.mjs [@octokit/openapi version]
//
// GitHub publishes the description in github/rest-api-description (MIT). The CI sandbox cannot
// reach that repository, so the script takes the same file from the npm package `@octokit/openapi`
// (MIT, a mirror of the description, with every `$ref` resolved: `api.github.com.deref.json`),
// keeps the operations listed below and strips documentation (descriptions, examples, titles, `x-`
// extensions). The file records the package version it came from. A new version is committed with
// the test run that shows the fake and schemas.ts still agree with it (openapi-drift.test.ts).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
export const OUT = join(ROOT, 'tests/fakes/github/openapi-subset.json');
export const PINNED = '24.0.0';

/** `METHOD path`, as endpoints.ts names them (the drift test checks the two lists agree). */
export const OPERATIONS = [
	['get', '/user'],
	['get', '/user/installations'],
	['get', '/user/installations/{installation_id}/repositories'],
	['get', '/user/repos'],
	['get', '/repos/{owner}/{repo}/branches'],
	['get', '/repos/{owner}/{repo}/commits'],
	['get', '/repos/{owner}/{repo}/git/ref/{ref}'],
	['get', '/repos/{owner}/{repo}/git/commits/{commit_sha}'],
	['get', '/repos/{owner}/{repo}/git/trees/{tree_sha}'],
	['get', '/repos/{owner}/{repo}/git/blobs/{file_sha}'],
	['post', '/repos/{owner}/{repo}/git/blobs'],
	['post', '/repos/{owner}/{repo}/git/trees'],
	['post', '/repos/{owner}/{repo}/git/commits'],
	['post', '/repos/{owner}/{repo}/git/refs'],
	['patch', '/repos/{owner}/{repo}/git/refs/{ref}'],
	['get', '/repos/{owner}/{repo}'],
	['get', '/repos/{owner}/{repo}/issues'],
	['post', '/repos/{owner}/{repo}/issues'],
	['patch', '/repos/{owner}/{repo}/issues/{issue_number}'],
	['get', '/repos/{owner}/{repo}/issues/{issue_number}'],
	['post', '/repos/{owner}/{repo}/issues/{issue_number}/assignees'],
	['delete', '/repos/{owner}/{repo}/issues/{issue_number}/assignees'],
	['get', '/repos/{owner}/{repo}/assignees'],
	['get', '/repos/{owner}/{repo}/labels'],
	['post', '/repos/{owner}/{repo}/labels'],
	['post', '/repos/{owner}/{repo}/issues/{issue_number}/labels'],
	['delete', '/repos/{owner}/{repo}/issues/{issue_number}/labels/{name}'],
];

const KEEP = new Set([
	'type',
	'nullable',
	'format',
	'enum',
	'properties',
	'required',
	'items',
	'anyOf',
	'oneOf',
	'allOf',
	'additionalProperties',
]);

/** A schema without its documentation. */
export function strip(s) {
	if (Array.isArray(s)) return s.map(strip);
	if (s === null || typeof s !== 'object') return s;
	const out = {};
	for (const [k, v] of Object.entries(s)) {
		if (k === 'properties') {
			out.properties = Object.fromEntries(Object.entries(v).map(([n, p]) => [n, strip(p)]));
		} else if (KEEP.has(k)) {
			out[k] = k === 'enum' || k === 'required' || k === 'type' ? v : strip(v);
		}
	}
	return out;
}

function jsonSchemaOf(content) {
	return content?.['application/json']?.schema;
}

export function subsetOf(description) {
	const operations = {};
	for (const [method, path] of OPERATIONS) {
		const op = description.paths?.[path]?.[method];
		if (!op) throw new Error(`the description has no ${method.toUpperCase()} ${path}`);
		const responses = {};
		for (const [status, r] of Object.entries(op.responses)) {
			const schema = jsonSchemaOf(r.content);
			if (/^2/.test(status)) responses[status] = schema ? strip(schema) : null;
		}
		operations[`${method.toUpperCase()} ${path}`] = {
			parameters: (op.parameters ?? []).map((p) => ({
				name: p.name,
				in: p.in,
				required: p.required === true,
			})),
			requestBody: op.requestBody ? strip(jsonSchemaOf(op.requestBody.content)) : null,
			// Every status the description lists, for the 2xx ones with their schema above.
			statuses: Object.keys(op.responses),
			responses,
		};
	}
	return operations;
}

function main() {
	const version = process.argv[2] ?? PINNED;
	const work = mkdtempSync(join(tmpdir(), 'gh-openapi-'));
	try {
		execFileSync('npm', ['pack', `@octokit/openapi@${version}`, '--silent'], {
			cwd: work,
			stdio: ['ignore', 'pipe', 'inherit'],
		});
		mkdirSync(join(work, 'x'));
		execFileSync('tar', ['-xzf', `octokit-openapi-${version}.tgz`, '-C', 'x'], { cwd: work });
		const file = join(work, 'x/package/generated/api.github.com.deref.json');
		const description = JSON.parse(readFileSync(file, 'utf8'));
		const subset = {
			source: {
				package: `@octokit/openapi@${version}`,
				file: 'generated/api.github.com.deref.json',
				upstream: 'https://github.com/github/rest-api-description',
				description: 'api.github.com',
				apiVersion: '2022-11-28',
				license: 'MIT',
				note: 'Generated by scripts/dev/refresh-github-openapi.mjs. Test-only: never shipped.',
			},
			operations: subsetOf(description),
		};
		writeFileSync(OUT, JSON.stringify(subset, null, '\t') + '\n');
		console.log(`wrote ${OUT} from @octokit/openapi@${version}`);
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
