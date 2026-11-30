// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A tiny typed client over `FakeGitHub.fetch` for the fake's own tests (and the specs that want to
 * push "as the app would"): it builds URLs with `githubUrl` and returns status, headers and JSON.
 */
import {
	GITHUB_ACCEPT,
	GITHUB_API_VERSION,
	GITHUB_ENDPOINTS,
	githubUrl,
	type EndpointParams,
	type EndpointQuery,
	type GitHubEndpointName,
} from '../../../src/lib/storage/github/endpoints';
import type { FakeGitHub } from './fake-github';

export interface Reply {
	readonly status: number;
	readonly headers: Headers;
	/** The JSON body; null for no body. */
	readonly json: unknown;
}

export async function send<N extends GitHubEndpointName>(
	gh: FakeGitHub,
	name: N,
	params: EndpointParams<N>,
	opts: {
		readonly token?: string | null;
		readonly query?: Partial<Record<EndpointQuery<N>, string>>;
		readonly body?: unknown;
		readonly headers?: Record<string, string>;
	} = {},
): Promise<Reply> {
	const e = GITHUB_ENDPOINTS[name];
	const headers: Record<string, string> = {
		accept: GITHUB_ACCEPT,
		'x-github-api-version': GITHUB_API_VERSION,
		...(opts.token === null || opts.token === undefined
			? {}
			: { authorization: `Bearer ${opts.token}` }),
		...opts.headers,
	};
	if (opts.body !== undefined) headers['content-type'] = 'application/json';
	const res = await gh.fetch(githubUrl(name, params, opts.query ?? {}), {
		method: e.method,
		headers,
		...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
	});
	const text = await res.text();
	return { status: res.status, headers: res.headers, json: text === '' ? null : JSON.parse(text) };
}

/** The same, for a path that is not in the endpoint table (a wrong URL, a relay call). */
export async function raw(
	gh: FakeGitHub,
	method: string,
	url: string,
	opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Reply> {
	const res = await gh.fetch(url, {
		method,
		headers: {
			...(opts.token === undefined ? {} : { authorization: `Bearer ${opts.token}` }),
			...(opts.body === undefined ? {} : { 'content-type': 'application/json' }),
			...opts.headers,
		},
		...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
	});
	const text = await res.text();
	return { status: res.status, headers: res.headers, json: text === '' ? null : JSON.parse(text) };
}

interface PushResult {
	/** The `updateRef` reply. */
	readonly update: Reply;
	readonly commit: string;
}

/**
 * What the provider's commit does (endpoints.ts, Commit): a blob per file, a tree on the base
 * commit's tree, a commit, then a non-forced `updateRef`. `base` is the commit the edit was made
 * on (default: the branch's head now); `parents` defaults to `[base]`.
 */
export async function push(
	gh: FakeGitHub,
	token: string,
	repo: string,
	files: Readonly<Record<string, string | Uint8Array>>,
	opts: { branch?: string; base?: string; parents?: readonly string[]; message?: string } = {},
): Promise<PushResult> {
	const [owner = '', name = ''] = repo.split('/');
	const p = { owner, repo: name };
	const branch = opts.branch ?? gh.repo(repo).defaultBranch;
	const base = opts.base ?? gh.head(repo, branch) ?? '';
	const baseCommit = (await send(gh, 'commit', { ...p, commit_sha: base }, { token })).json as {
		tree: { sha: string };
	};
	const tree: unknown[] = [];
	for (const [path, v] of Object.entries(files)) {
		const content = Buffer.from(typeof v === 'string' ? Buffer.from(v, 'utf8') : v).toString(
			'base64',
		);
		const blob = await send(gh, 'createBlob', p, { token, body: { content, encoding: 'base64' } });
		tree.push({ path, mode: '100644', type: 'blob', sha: (blob.json as { sha: string }).sha });
	}
	const t = await send(gh, 'createTree', p, {
		token,
		body: { base_tree: baseCommit.tree.sha, tree },
	});
	const c = await send(gh, 'createCommit', p, {
		token,
		body: {
			message: opts.message ?? 'Update plan',
			tree: (t.json as { sha: string }).sha,
			parents: opts.parents ?? [base],
		},
	});
	const commit = (c.json as { sha: string }).sha;
	const update = await send(
		gh,
		'updateRef',
		{ ...p, ref: `heads/${branch}` },
		{ token, body: { sha: commit, force: false } },
	);
	return { update, commit };
}
