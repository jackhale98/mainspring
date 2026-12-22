// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Over 400 lines because the table, its contract notes and the URLs made from it are one contract.
 *
 * Every GitHub call Mainspring makes (phase-4.md 7.3, 10.1, 13.3; ADR-0019 #2, #3): the REST
 * endpoints on `api.github.com` and the two sign-in calls the worker relays. The GitHub provider
 * (T8: `api.ts`, `auth.ts`) builds its requests from this table, and the fake GitHub (T9:
 * `tests/fakes/github/`) answers exactly these, so neither is written against a guess. The drift
 * test (13.3) checks the fake's responses against GitHub's OpenAPI description at `path`. The
 * request and response bodies are in schemas.ts (`GitHubIo`, one entry per endpoint here).
 *
 * ## Contract
 *
 * - **Hosts** (10.1). REST calls go to `GITHUB_API_ORIGIN` with `Authorization: Bearer <token>`,
 *   `Accept: GITHUB_ACCEPT` and `X-GitHub-Api-Version: GITHUB_API_VERSION`, through net.ts on the
 *   main thread (so Playwright can route them). The sign-in calls go to the configured worker
 *   origin and never carry a token of ours. net.ts refuses every other host.
 * - **Bytes** (ADR-0003). Blobs are read and written base64 (`encoding: 'base64'`), decoded to and
 *   from bytes, never through text, so a file's bytes round-trip exactly. A blob with another
 *   encoding is a `server` error.
 * - **Only `dir`** (7.3, 7.4). The provider walks the commit's tree to `dir` one level at a time
 *   (`tree` without `recursive`), then lists `dir`'s own tree with `recursive=1`; a listing with
 *   `truncated: true` is `too-large`. Only `blob` entries that are plan files are read.
 * - **Commit** (7.3). `createBlob` per changed file, `createTree` with `base_tree` (the base
 *   commit's tree: every other file is kept; a file keeps its mode, a new one is `100644`),
 *   `createCommit` with `WriteRequest.parents` (default `[base]`), then `updateRef` with
 *   `force: false` (the type allows nothing else). Nothing is ever deleted.
 * - **Conditional head.** `ref` is sent with `If-None-Match` from the last ETag the provider holds
 *   for that branch; a 304 means the head it holds, and does not count against the rate limit.
 * - **Statuses** (types.ts `StorageError`):
 *
 *   | Status | Meaning |
 *   | --- | --- |
 *   | `ok` | the response body is the endpoint's `response` |
 *   | 304 (`ref`) | unchanged: the head the provider holds |
 *   | 401 | the token expired or was revoked: an app token is refreshed once, then `auth` |
 *   | 403 or 429 with `retry-after` or `x-ratelimit-remaining: 0` | `rate-limited` |
 *   | 403 otherwise | `permission` |
 *   | 404 | `not-found` (also a private repository the account cannot see) |
 *   | 422 (`updateRef`) | `moved` when `ref` then differs from the base; otherwise `server` |
 *   | other, 5xx | `server` |
 *   | fetch `TypeError` | `offline` |
 *
 * Contract notes (T3):
 * - `branches` is added to 7.3's list: Open from GitHub lets the user pick the branch, with the
 *   default preselected (11.1), and 7.3 lists no call that lists branches. The repository's
 *   `default_branch` comes from the repository lists.
 * - The sign-in relay's paths (`SIGN_IN_RELAY`) are T3's proposal: the worker forwards each to
 *   the GitHub URL named beside it and adds the client secret to a refresh and to
 *   the web flow's exchange (phase-4.md 45). T10 sets up the
 *   worker; if its routes differ, this table is the one place to change.
 * - `commits` and `createRef` (T42, phase-4.md 44) list the versions of a plan's folder and make a
 *   branch. `createRef` answers 422 when the branch is there already (versions.ts asks `ref` then).
 * - Pagination: list endpoints take `per_page` (at most 100) and `page`; the provider asks for the
 *   next page while a page is full.
 *
 * Contract notes (T8, the provider; github/errors.ts and net.ts, T8 review):
 * - Statuses the table above leaves open:
 *   - 409 ("Git Repository is empty") is `not-found`: `head` answers null and the listing has no
 *     plan folder, since these endpoints cannot make a repository's first commit.
 *   - 410 is `not-found`, as 404 is.
 *   - A 3xx (a renamed or moved repository) is `not-found`: redirects are not followed
 *     (`redirect: 'manual'`), so a token never follows one.
 *   - A 429 without `retry-after` or `x-ratelimit-remaining: 0`, and a 403 whose message names a
 *     secondary rate limit, are `rate-limited` (60 s, as GitHub's documentation asks).
 *   - A request that still times out after its retries is `offline`.
 *   - Secondary-limit waits are at most 60 s per call in all, then `rate-limited`. A token refresh
 *     and a device-code exchange are sent once (`retries: 0`): GitHub may have carried one out
 *     before its answer was lost, and the same call again could only be refused.
 * - **Headers a page may not read** (verify on the real site, T10 and the device smoke 18.15):
 *   `github-authentication-token-expiration` (a pasted token's expiry) and
 *   `x-accepted-github-permissions` (what a 403 needed) are probably not in GitHub's
 *   `Access-Control-Expose-Headers`. The code works without them: the expiry is null, and a 403
 *   is `permission` without the permission named, so the UI words it generically.
 * - **`permissions.push` is a hint** (verify against the real GitHub at T10 and the device
 *   smoke). In `GET /user/repos` it is likely the user's role, not a fine-grained token's
 *   "Contents" permission; sign-in decides write access with a probe, `createBlob` of an empty
 *   blob (201 can write, 403 on the repository asked about read only; a 422 or a 403 elsewhere
 *   leaves the hint), which makes nothing reachable (token-sign-in.ts). Check the empty blob on
 *   the real site at T10.
 * - `tree` is also asked with a commit SHA for `tree_sha` (a branch head's whole tree), which
 *   GitHub takes.
 *
 * Contract notes (Phase 5, issues; src/lib/issues, ADR-0021):
 * - The rows from `repo` to `removeLabel` are asked only by the issues adapter, after the person opened Issues.
 * - The two `DELETE`s take a label or a person off an issue. No label, issue or file is ever deleted.
 * - `createIssue` is sent once (`CallOptions.once`); the others may be repeated.
 * - `issues` answers with pull requests too (they carry `pull_request`), and 410 when issues are turned off.
 */

export const GITHUB_API_ORIGIN = 'https://api.github.com';
export const GITHUB_API_VERSION = '2022-11-28';
export const GITHUB_ACCEPT = 'application/vnd.github+json';

export type GitHubMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface GitHubEndpoint {
	readonly method: GitHubMethod;
	/**
	 * The path template as GitHub's OpenAPI description names it. A `{name}` stands for one
	 * segment; `{ref}` for one or more (`heads/feature/x`), each encoded on its own.
	 */
	readonly path: string;
	/** The statuses that carry the endpoint's `response`. */
	readonly ok: readonly number[];
	/** The query parameters the provider may send; `githubUrl` refuses others. */
	readonly query: readonly string[];
	/** Sent with `If-None-Match` (module comment). */
	readonly conditional: boolean;
	/** Used with the GitHub App's sign-in, a pasted token, or both (18.2). */
	readonly signIn: 'app' | 'token' | 'both';
}

const LIST = ['per_page', 'page'] as const;

/** 7.3's endpoints (plus `branches`, contract notes). */
export const GITHUB_ENDPOINTS = {
	/** Who is signed in. */
	user: { method: 'GET', path: '/user', ok: [200], query: [], conditional: false, signIn: 'both' },
	/** The app's installations the user can reach (one per account that installed it). */
	installations: {
		method: 'GET',
		path: '/user/installations',
		ok: [200],
		query: LIST,
		conditional: false,
		signIn: 'app',
	},
	/** The repositories of one installation. */
	installationRepos: {
		method: 'GET',
		path: '/user/installations/{installation_id}/repositories',
		ok: [200],
		query: LIST,
		conditional: false,
		signIn: 'app',
	},
	/** With a token: the repositories it can reach. */
	userRepos: {
		method: 'GET',
		path: '/user/repos',
		ok: [200],
		query: LIST,
		conditional: false,
		signIn: 'token',
	},
	branches: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/branches',
		ok: [200],
		query: LIST,
		conditional: false,
		signIn: 'both',
	},
	/** The commits that touched `path`, from `sha` back (T42): newest first. */
	commits: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/commits',
		ok: [200],
		query: ['sha', 'path', ...LIST],
		conditional: false,
		signIn: 'both',
	},
	/** The head of a branch: `ref` is `heads/<branch>` (`branchRef`). */
	ref: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/git/ref/{ref}',
		ok: [200],
		query: [],
		conditional: true,
		signIn: 'both',
	},
	commit: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/git/commits/{commit_sha}',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	tree: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/git/trees/{tree_sha}',
		ok: [200],
		query: ['recursive'],
		conditional: false,
		signIn: 'both',
	},
	blob: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/git/blobs/{file_sha}',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	createBlob: {
		method: 'POST',
		path: '/repos/{owner}/{repo}/git/blobs',
		ok: [201],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	createTree: {
		method: 'POST',
		path: '/repos/{owner}/{repo}/git/trees',
		ok: [201],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	createCommit: {
		method: 'POST',
		path: '/repos/{owner}/{repo}/git/commits',
		ok: [201],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	/** Makes a branch (T42): the body's `ref` is `refs/heads/<branch>`. */
	createRef: {
		method: 'POST',
		path: '/repos/{owner}/{repo}/git/refs',
		ok: [201],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	/** Moves a branch: `ref` is `heads/<branch>`; never forced. */
	updateRef: {
		method: 'PATCH',
		path: '/repos/{owner}/{repo}/git/refs/{ref}',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	/** Whether it is public, and has issues turned on. */
	repo: {
		method: 'GET',
		path: '/repos/{owner}/{repo}',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	issues: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/issues',
		ok: [200],
		query: ['state', 'sort', 'direction', ...LIST],
		conditional: false,
		signIn: 'both',
	},
	createIssue: {
		method: 'POST',
		path: '/repos/{owner}/{repo}/issues',
		ok: [201],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	updateIssue: {
		method: 'PATCH',
		path: '/repos/{owner}/{repo}/issues/{issue_number}',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	/** One issue, read before its text is written. */
	issue: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/issues/{issue_number}',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	/** Who can be assigned. */
	assignees: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/assignees',
		ok: [200],
		query: LIST,
		conditional: false,
		signIn: 'both',
	},
	/** People put on and taken off one issue: never its whole list, which another person may have changed. */
	addAssignees: {
		method: 'POST',
		path: '/repos/{owner}/{repo}/issues/{issue_number}/assignees',
		ok: [201],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	removeAssignees: {
		method: 'DELETE',
		path: '/repos/{owner}/{repo}/issues/{issue_number}/assignees',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	/** The repository's labels: how it writes "in progress", if it has it. */
	labels: {
		method: 'GET',
		path: '/repos/{owner}/{repo}/labels',
		ok: [200],
		query: LIST,
		conditional: false,
		signIn: 'both',
	},
	createLabel: {
		method: 'POST',
		path: '/repos/{owner}/{repo}/labels',
		ok: [201],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	addLabels: {
		method: 'POST',
		path: '/repos/{owner}/{repo}/issues/{issue_number}/labels',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
	removeLabel: {
		method: 'DELETE',
		path: '/repos/{owner}/{repo}/issues/{issue_number}/labels/{name}',
		ok: [200],
		query: [],
		conditional: false,
		signIn: 'both',
	},
} as const satisfies Readonly<Record<string, GitHubEndpoint>>;

export type GitHubEndpointName = keyof typeof GITHUB_ENDPOINTS;

/** The `{name}`s of a path template. */
export type PathParams<P extends string> = P extends `${string}{${infer K}}${infer Rest}`
	? K | PathParams<Rest>
	: never;
export type EndpointParams<N extends GitHubEndpointName> = Readonly<
	Record<PathParams<(typeof GITHUB_ENDPOINTS)[N]['path']>, string>
>;
export type EndpointQuery<N extends GitHubEndpointName> =
	(typeof GITHUB_ENDPOINTS)[N]['query'][number];

/** The `ref` of a branch, for `ref` and `updateRef`. */
export function branchRef(branch: string): string {
	return `heads/${branch}`;
}

/** `{ref}` keeps its '/' between segments; every other parameter is one encoded segment. */
function encodeParam(key: string, value: string): string {
	if (key !== 'ref') return encodeURIComponent(value);
	const parts = value.split('/');
	if (parts.some((p) => p === '')) throw new Error(`githubUrl: bad ref ${JSON.stringify(value)}`);
	return parts.map(encodeURIComponent).join('/');
}

/**
 * The URL of one endpoint. Throws on an empty parameter or a query name the endpoint does not
 * list (a bug, never the user's input).
 */
export function githubUrl<N extends GitHubEndpointName>(
	name: N,
	params: EndpointParams<N>,
	query: Partial<Readonly<Record<EndpointQuery<N>, string>>> = {},
): string {
	const e: GitHubEndpoint = GITHUB_ENDPOINTS[name];
	const values: Readonly<Record<string, string | undefined>> = params;
	const path = e.path.replace(/\{(\w+)\}/g, (_m, key: string) => {
		const v = values[key];
		if (v === undefined || v === '') throw new Error(`githubUrl ${name}: no ${key}`);
		return encodeParam(key, v);
	});
	const search = new URLSearchParams();
	for (const [k, v] of Object.entries<string | undefined>(query)) {
		if (!e.query.includes(k)) throw new Error(`githubUrl ${name}: no query ${k}`);
		if (v !== undefined) search.set(k, v);
	}
	const s = search.toString();
	return `${GITHUB_API_ORIGIN}${path}${s ? `?${s}` : ''}`;
}

/** A request `matchGitHubRequest` recognised, narrowed by `name`. */
export type GitHubRequestMatch = {
	[N in GitHubEndpointName]: {
		readonly name: N;
		readonly params: EndpointParams<N>;
		readonly query: Readonly<Record<string, string>>;
	};
}[GitHubEndpointName];

interface Pattern {
	readonly name: GitHubEndpointName;
	readonly method: GitHubMethod;
	readonly keys: readonly string[];
	readonly re: RegExp;
}

let patterns: readonly Pattern[] | null = null;

function compile(): readonly Pattern[] {
	return (Object.keys(GITHUB_ENDPOINTS) as GitHubEndpointName[]).map((name) => {
		const e: GitHubEndpoint = GITHUB_ENDPOINTS[name];
		const keys: string[] = [];
		const source = e.path.replace(/\{(\w+)\}/g, (_m, key: string) => {
			keys.push(key);
			return key === 'ref' ? '([^?#]+)' : '([^/?#]+)';
		});
		return { name, method: e.method, keys, re: new RegExp(`^${source}$`) };
	});
}

function decodeParam(key: string, raw: string): string {
	return key === 'ref' ? raw.split('/').map(decodeURIComponent).join('/') : decodeURIComponent(raw);
}

/**
 * Which endpoint a request is, with its decoded parameters and every query parameter it carries;
 * null for any other request (another host, method or path, or a malformed escape). The inverse
 * of `githubUrl`: the fake routes with it.
 */
export function matchGitHubRequest(method: string, url: string): GitHubRequestMatch | null {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return null;
	}
	if (u.origin !== GITHUB_API_ORIGIN) return null;
	patterns ??= compile();
	for (const p of patterns) {
		if (p.method !== method.toUpperCase()) continue;
		const m = p.re.exec(u.pathname);
		if (!m) continue;
		const params: Record<string, string> = {};
		try {
			p.keys.forEach((k, i) => (params[k] = decodeParam(k, m[i + 1] ?? '')));
		} catch {
			return null;
		}
		if (params['ref']?.split('/').includes('')) return null;
		const query = Object.fromEntries(u.searchParams);
		return { name: p.name, params, query } as GitHubRequestMatch;
	}
	return null;
}

/**
 * The sign-in calls of the worker (7.3 option B, ADR-0019 #2), by path on the worker origin, each with
 * the GitHub URL it forwards to. All are `POST` with a JSON body and `Accept: application/json`, and
 * GitHub answers 200 with either a result or `{ error }`. `ways` is the worker's own: `{ web: true }`
 * when it holds the client secret, so that the web flow can be finished (web-flow.ts).
 */
export const SIGN_IN_RELAY = {
	deviceCode: {
		method: 'POST',
		path: '/github/login/device/code',
		github: 'https://github.com/login/device/code',
	},
	accessToken: {
		method: 'POST',
		path: '/github/login/oauth/access_token',
		github: 'https://github.com/login/oauth/access_token',
	},
	ways: { method: 'POST', path: '/github/login/ways', github: null },
} as const;

/** Where the web flow sends the page: GitHub's own sign-in and approval (never fetched). */
export const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';

/** Where the user enters the device code (opened in a new tab, never fetched). */
export const DEVICE_VERIFICATION_URL = 'https://github.com/login/device';
