// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Over 400 lines because the fake is one object: its state, controls and `handle` share private
 * state, and splitting them would only pass that state around (the endpoint handlers and the
 * device flow, which need little of it, are in routes.ts, issues.ts and device.ts).
 *
 * The fake GitHub (phase-4.md 13.3, ADR-0019): one in-memory GitHub that answers exactly the
 * endpoints of `src/lib/storage/github/endpoints.ts` and the two relayed sign-in calls, with
 * GitHub's semantics for what the provider relies on. The state is one object, so every client of
 * the same instance (a vitest `fetch`, two Playwright contexts) sees the same repositories.
 *
 *   const gh = new FakeGitHub();
 *   gh.addToken('ghp_x', { login: 'me', contents: 'write' });
 *   gh.seedRepo({ owner: 'me', name: 'plans', files: { 'a.tjp': 'project p "P" 2026-01-01 +1m' } });
 *   const res = await gh.fetch('https://api.github.com/user', { headers: { authorization: 'Bearer ghp_x' } });
 *
 * The endpoint handlers are in routes.ts, issues in issues.ts and
 * issue-routes.ts, the sign-in flow in device.ts, git
 * objects in git.ts and store.ts. Time is a manual clock (`gh.clock`): commit dates, token expiry and rate-limit resets
 * follow it, so a run is deterministic. A request to any other host throws a `TypeError`, as a
 * `fetch` that cannot connect does.
 */
import { createHash } from 'node:crypto';
import {
	GITHUB_API_ORIGIN,
	SIGN_IN_RELAY,
	matchGitHubRequest,
	type GitHubEndpointName,
	type GitHubRequestMatch,
} from '../../../src/lib/storage/github/endpoints';
import { DeviceFlows, type Approval, type MintedToken } from './device';
import { makeCommit, type Bytes, type Signature } from './git';
import type { Api } from './http';
import { FakeIssues, type IssueSnapshot, type SeedIssue } from './issues';
import { routeApi } from './routes';
import { GitRepo, type FileRef } from './store';

export type FakeEndpoint = GitHubEndpointName | 'deviceCode' | 'accessToken' | 'ways';
export type Files = Readonly<Record<string, string | Bytes | null>>;

export interface FakeGitHubOptions {
	/** The worker's origin that relays the sign-in calls (default `https://auth.mainspring.test`). */
	readonly relayOrigin?: string;
	/** The GitHub App's client id the relay accepts (default `Iv1.mainspring-fake`). */
	readonly clientId?: string;
	/** Requests per hour and token (default 5000). */
	readonly rateLimit?: number;
	/** Answer a device-flow poll that comes before the interval with `slow_down` (default false). */
	readonly enforceInterval?: boolean;
	/** A tree with more entries is `truncated` (default 100000, GitHub's limit). */
	readonly maxTreeEntries?: number;
}

export interface TokenOptions {
	readonly login: string;
	/** A pasted token (default) or a GitHub App user token. */
	readonly kind?: 'pat' | 'app';
	/** The token's contents permission (default `write`). */
	readonly contents?: 'read' | 'write';
	/** The token's Issues permission (default `write`). */
	readonly issues?: 'none' | 'read' | 'write';
	/** `'all'` (default) or the `owner/name` of the repositories it was given access to. */
	readonly repos?: 'all' | readonly string[];
	/** Seconds on the fake clock until it stops working; omit for never. */
	readonly expiresIn?: number;
}
export interface TokenRecord {
	readonly token: string;
	readonly login: string;
	readonly kind: 'pat' | 'app';
	/** Tests may change what a token can do after it was made. */
	contents: 'read' | 'write';
	issues: 'none' | 'read' | 'write';
	repos: 'all' | ReadonlySet<string>;
	expiresAt: number | null;
	revoked: boolean;
}

export interface Match {
	readonly endpoint?: FakeEndpoint;
	readonly method?: string;
	/** `owner/name`, any case. */
	readonly repo?: string;
}
export interface FailSpec extends Match {
	readonly status: number;
	readonly headers?: Readonly<Record<string, string>>;
	/** The JSON body (default `{ message, documentation_url }`). */
	readonly body?: unknown;
	/** How many matching requests fail (default 1). */
	readonly times?: number;
	/** Let this many matching requests through first. */
	readonly skip?: number;
}
export interface HandleOptions {
	/**
	 * Answer a conditional read that matches with 200 and the full body, though the request log
	 * says 304. Playwright's WebKit cannot fulfill a 3xx (`route.fulfill` refuses it), so the
	 * Playwright installer sets this there; a provider that compares the head's SHA still sees
	 * "unchanged". Vitest and Chromium get the real 304.
	 */
	readonly fullBodyFor304?: boolean;
}
export interface Hold {
	/** Resolves when a matching request has arrived and waits. */
	readonly arrived: Promise<void>;
	/** Lets it go on. */
	release(): void;
}

export interface RecordedRequest {
	readonly seq: number;
	readonly method: string;
	readonly url: string;
	/** The endpoint's name in endpoints.ts (or `deviceCode`, `accessToken`); null if none matched. */
	readonly endpoint: FakeEndpoint | null;
	readonly params: Readonly<Record<string, string>>;
	readonly query: Readonly<Record<string, string>>;
	/** Lower-case names. */
	readonly headers: Readonly<Record<string, string>>;
	/** The bearer token the request carried. */
	readonly token: string | null;
	/** The parsed JSON body (or form body), else the text, else null. */
	readonly body: unknown;
	/** Null while it is in flight, or when it was refused as a network failure. */
	status: number | null;
	/** The fake clock when it arrived. */
	readonly at: number;
}

interface Bucket {
	used: number;
	resetAt: number;
}

const ORIGIN = Date.UTC(2026, 0, 1);

function hex(label: string): string {
	return createHash('sha1').update(label).digest('hex');
}

function bytesOf(v: string | Bytes): Bytes {
	return typeof v === 'string' ? Buffer.from(v, 'utf8') : v;
}

function parseBody(text: string): unknown {
	if (text === '') return null;
	try {
		return JSON.parse(text);
	} catch {
		if (/^[\w.%+-]+=/.test(text)) return Object.fromEntries(new URLSearchParams(text));
		return text;
	}
}

export class FakeGitHub {
	readonly relayOrigin: string;
	readonly clientId: string;
	readonly maxTreeEntries: number;
	readonly rateLimit: number;
	/** The manual clock: milliseconds since the epoch, from 2026-01-01T00:00:00Z. */
	readonly clock = {
		ms: ORIGIN,
		now(): number {
			return this.ms;
		},
		advance(ms: number): void {
			this.ms += ms;
		},
	};
	readonly device: DeviceFlows;
	/** Issues, labels and who can be assigned (issues.ts); the tests use the methods below. */
	readonly tracker = new FakeIssues(this);
	readonly repos = new Map<string, GitRepo>();
	readonly tokens = new Map<string, TokenRecord>();
	readonly users = new Map<string, number>();
	private readonly installs = new Map<string, number>();
	private readonly refreshTokens = new Map<string, { approval: Approval; used: boolean }>();
	private readonly buckets = new Map<string, Bucket>();
	private readonly failures: { spec: FailSpec; skip: number; left: number }[] = [];
	private readonly holds: { match: Match; arrived: () => void; release: Promise<void> }[] = [];
	private readonly log: RecordedRequest[] = [];
	private offline = false;
	private counter = 0;

	constructor(opts: FakeGitHubOptions = {}) {
		this.relayOrigin = opts.relayOrigin ?? 'https://auth.mainspring.test';
		this.clientId = opts.clientId ?? 'Iv1.mainspring-fake';
		this.rateLimit = opts.rateLimit ?? 5000;
		this.maxTreeEntries = opts.maxTreeEntries ?? 100_000;
		this.device = new DeviceFlows({
			now: () => this.clock.now(),
			clientId: this.clientId,
			enforceInterval: opts.enforceInterval ?? false,
			mint: (a) => this.mintAppToken(a),
			refresh: (rt) => {
				const r = this.refreshTokens.get(rt);
				if (!r || r.used) return null;
				r.used = true;
				return this.mintAppToken(r.approval);
			},
		});
	}

	// Setup ------------------------------------------------------------------------------------

	/** The hosts the fake serves: route them (playwright.ts) and allow them in the network guard. */
	get hosts(): readonly string[] {
		return [new URL(GITHUB_API_ORIGIN).host, new URL(this.relayOrigin).host];
	}

	userId(login: string): number {
		let id = this.users.get(login.toLowerCase());
		if (id === undefined) this.users.set(login.toLowerCase(), (id = 100 + this.users.size));
		return id;
	}

	addToken(token: string, opts: TokenOptions): TokenRecord {
		this.userId(opts.login);
		const rec: TokenRecord = {
			token,
			login: opts.login,
			kind: opts.kind ?? 'pat',
			contents: opts.contents ?? 'write',
			issues: opts.issues ?? 'write',
			repos:
				opts.repos === undefined || opts.repos === 'all'
					? 'all'
					: new Set(opts.repos.map((r) => r.toLowerCase())),
			expiresAt: opts.expiresIn === undefined ? null : this.clock.now() + opts.expiresIn * 1000,
			revoked: false,
		};
		this.tokens.set(token, rec);
		return rec;
	}

	/** The token now answers 401, as when GitHub revokes it or it expires. */
	expireToken(token: string): void {
		const t = this.tokens.get(token);
		if (!t) throw new Error(`fake GitHub: no token ${token}`);
		t.revoked = true;
	}

	seedRepo(opts: {
		readonly owner: string;
		readonly name: string;
		readonly private?: boolean;
		readonly defaultBranch?: string;
		/** Archived: it lists with `archived: true` and refuses every write (403). */
		readonly archived?: boolean;
		/** No commit at all: the git endpoints answer 409. */
		readonly empty?: boolean;
		readonly files?: Files;
		readonly message?: string;
	}): string {
		this.userId(opts.owner);
		const repo = new GitRepo(
			1000 + this.repos.size,
			opts.owner,
			opts.name,
			opts.private ?? true,
			opts.defaultBranch ?? 'main',
			opts.archived ?? false,
		);
		this.repos.set(repo.fullName.toLowerCase(), repo);
		if (opts.empty !== true) {
			this.commit(repo.fullName, {
				files: opts.files ?? {},
				message: opts.message ?? 'Initial commit',
				branch: repo.defaultBranch,
				author: opts.owner,
			});
		}
		return repo.fullName;
	}

	// Outside changes ("theirs") and reading back -------------------------------------------------

	/**
	 * A commit made outside the app, on top of the branch's head: `files` are written (`null`
	 * deletes). The branch moves with no fast-forward check and is created if it does not exist.
	 */
	commit(
		repo: string,
		opts: { files: Files; message?: string; branch?: string; author?: string },
	): string {
		const r = this.repo(repo);
		const branch = opts.branch ?? r.defaultBranch;
		const parent = r.head(branch);
		const files = new Map<string, FileRef>();
		const parentCommit = parent === null ? null : r.commit(parent);
		if (parentCommit) r.flatten(parentCommit.tree).forEach((v, k) => files.set(k, v));
		for (const [path, v] of Object.entries(opts.files)) {
			if (v === null) files.delete(path);
			else files.set(path, { mode: '100644', sha: r.putBlob(bytesOf(v)) });
		}
		const sha = r.put(
			makeCommit({
				tree: r.buildTree(files),
				parents: parent === null ? [] : [parent],
				author: this.signature(opts.author ?? 'theirs'),
				message: opts.message ?? 'Change from elsewhere',
			}),
		);
		r.setRef(`refs/heads/${branch}`, sha);
		this.clock.advance(1000);
		return sha;
	}

	/** A branch at the head of `from` (default branch if omitted). */
	branch(repo: string, name: string, from?: string): string {
		const r = this.repo(repo);
		const sha = r.head(from ?? r.defaultBranch);
		if (sha === null) throw new Error(`fake GitHub: ${repo} has no ${from ?? r.defaultBranch}`);
		r.setRef(`refs/heads/${name}`, sha);
		return sha;
	}

	repo(fullName: string): GitRepo {
		const r = this.repos.get(fullName.toLowerCase());
		if (!r) throw new Error(`fake GitHub: no repository ${fullName}`);
		return r;
	}

	head(repo: string, branch?: string): string | null {
		const r = this.repo(repo);
		return r.head(branch ?? r.defaultBranch);
	}

	/** The files of a branch's head under `dir` (all of them by default), by path below `dir`. */
	files(repo: string, opts: { branch?: string; dir?: string } = {}): Record<string, Buffer> {
		const r = this.repo(repo);
		const head = r.head(opts.branch ?? r.defaultBranch);
		const commit = head === null ? null : r.commit(head);
		if (!commit) return {};
		const prefix = opts.dir === undefined || opts.dir === '' ? '' : `${opts.dir}/`;
		const out: Record<string, Buffer> = {};
		for (const [path, f] of r.flatten(commit.tree)) {
			if (!path.startsWith(prefix)) continue;
			const blob = r.blob(f.sha);
			if (blob) out[path.slice(prefix.length)] = Buffer.from(blob.data);
		}
		return out;
	}

	/** One file's text, or null if the branch has none at `path`. */
	text(repo: string, path: string, branch?: string): string | null {
		const f = this.files(repo, branch === undefined ? {} : { branch })[path];
		return f === undefined ? null : f.toString('utf8');
	}

	/** The commit SHAs of a branch, newest first. */
	history(repo: string, branch?: string): string[] {
		const r = this.repo(repo);
		return r.history(r.head(branch ?? r.defaultBranch));
	}

	// Issues -----------------------------------------------------------------------------------

	/** An issue (or a pull request) made outside the app, by someone else unless `author` says; its number. */
	addIssue(repo: string, issue: SeedIssue): number {
		return this.tracker.add(this.repo(repo), issue);
	}
	/** One issue as it is now. */
	issue(repo: string, number: number): IssueSnapshot {
		return this.tracker.snapshot(this.repo(repo), number);
	}
	/** Every issue and pull request as it is now, oldest first. */
	issues(repo: string): IssueSnapshot[] {
		return this.tracker.snapshots(this.repo(repo));
	}
	/** Who can be assigned (default: the owner, and the login of every token that has the repository). */
	setAssignable(repo: string, logins: readonly string[]): void {
		this.tracker.setAssignable(this.repo(repo), logins);
	}
	setIssuesEnabled(repo: string, enabled: boolean): void {
		this.tracker.setEnabled(this.repo(repo), enabled);
	}
	/** The names of the repository's labels, in the order they were made. */
	labels(repo: string): string[] {
		return this.tracker.labels(this.repo(repo));
	}
	addLabel(repo: string, name: string): void {
		this.tracker.addLabel(this.repo(repo), name);
	}
	/** Deletes a label from the repository, and so from its issues. */
	deleteLabel(repo: string, name: string): void {
		this.tracker.deleteLabel(this.repo(repo), name);
	}

	// Controls ---------------------------------------------------------------------------------

	/** The next matching request(s) get this answer instead of the real one. */
	failNext(spec: FailSpec): void {
		this.failures.push({ spec, skip: spec.skip ?? 0, left: spec.times ?? 1 });
	}

	/** Drops every answer `failNext` and `rateLimited` still hold (a limit that is over). */
	clearFailures(): void {
		this.failures.length = 0;
	}

	/**
	 * Rate limiting as GitHub answers it: with `retryAfter` (seconds) a secondary limit, 403 or 429
	 * with `retry-after`; without it the primary limit, 403 with `x-ratelimit-remaining: 0`.
	 */
	rateLimited(spec: Match & { status?: 403 | 429; retryAfter?: number; times?: number }): void {
		const reset = Math.floor(this.clock.now() / 1000) + (spec.retryAfter ?? 3600);
		const secondary = spec.retryAfter !== undefined || spec.status === 429;
		this.failNext({
			...spec,
			status: spec.status ?? 403,
			headers: {
				...(spec.retryAfter === undefined ? {} : { 'retry-after': String(spec.retryAfter) }),
				'x-ratelimit-remaining': '0',
				'x-ratelimit-reset': String(reset),
			},
			body: {
				message: secondary
					? 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.'
					: 'API rate limit exceeded',
				documentation_url: 'https://docs.github.com/rest/overview/rate-limits-for-the-rest-api',
			},
		});
	}

	/** Every request of this token answers the primary rate limit until the window resets. */
	exhaustRateLimit(token: string): void {
		this.bucket(token).used = this.rateLimit;
	}

	/** The next matching request waits until `release()`; the race tests use it. */
	hold(match: Match = {}): Hold {
		let arrived!: () => void;
		let release!: () => void;
		const a = new Promise<void>((r) => (arrived = r));
		const r = new Promise<void>((res) => (release = res));
		this.holds.push({ match, arrived, release: r });
		return { arrived: a, release };
	}

	/** Every request fails like a network error (a `TypeError`), until set back. */
	setOffline(offline: boolean): void {
		this.offline = offline;
	}

	/** Every request so far, oldest first. */
	get requests(): readonly RecordedRequest[] {
		return this.log;
	}
	requestsOf(endpoint: FakeEndpoint): RecordedRequest[] {
		return this.log.filter((r) => r.endpoint === endpoint);
	}
	clearRequests(): void {
		this.log.length = 0;
	}

	// Internals used by routes.ts ----------------------------------------------------------------

	now(): number {
		return this.clock.now();
	}

	findRepo(owner: string, name: string): GitRepo | null {
		return this.repos.get(`${owner}/${name}`.toLowerCase()) ?? null;
	}

	/** What a token may do in a repository: `none` reads as 404, `read` writes as 403. */
	accessOf(repo: GitRepo, token: TokenRecord): 'none' | 'read' | 'write' {
		const granted = token.repos === 'all' || token.repos.has(repo.fullName.toLowerCase());
		if (granted) return token.contents;
		return repo.isPrivate ? 'none' : 'read';
	}

	/** The repositories a token was given access to (not every public one). */
	grantedRepos(token: TokenRecord): GitRepo[] {
		return [...this.repos.values()].filter(
			(r) => token.repos === 'all' || token.repos.has(r.fullName.toLowerCase()),
		);
	}

	installationId(owner: string): number {
		let id = this.installs.get(owner.toLowerCase());
		if (id === undefined) this.installs.set(owner.toLowerCase(), (id = 5000 + this.installs.size));
		return id;
	}

	signature(login: string): Signature {
		return {
			name: login,
			email: `${this.userId(login)}+${login}@users.noreply.github.com`,
			time: Math.floor(this.clock.now() / 1000),
		};
	}

	private mintAppToken(a: Approval): MintedToken {
		const n = ++this.counter;
		const access = `ghu_${hex(`access-${n}`).slice(0, 36)}`;
		const refresh = `ghr_${hex(`refresh-${n}`)}`;
		const expiresIn = a.expiresIn === undefined ? 28_800 : a.expiresIn;
		this.addToken(access, {
			login: a.login ?? 'octocat',
			kind: 'app',
			contents: a.contents ?? 'write',
			issues: a.issues ?? 'write',
			repos: a.repos ?? 'all',
			...(expiresIn === null ? {} : { expiresIn }),
		});
		this.refreshTokens.set(refresh, { approval: a, used: false });
		return { access_token: access, refresh_token: refresh, expires_in: expiresIn };
	}

	private bucket(token: string): Bucket {
		let b = this.buckets.get(token);
		if (!b || this.clock.now() >= b.resetAt) {
			b = { used: 0, resetAt: this.clock.now() + 3_600_000 };
			this.buckets.set(token, b);
		}
		return b;
	}

	// The fetch ----------------------------------------------------------------------------------

	/** A `fetch`-compatible function over the fake. */
	readonly fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
		this.handle(new Request(input, init));

	/** Answers one request; rejects with a `TypeError` for a host the fake does not serve. */
	async handle(req: Request, opts: HandleOptions = {}): Promise<Response> {
		if (this.offline) throw new TypeError('Failed to fetch (the fake GitHub is offline)');
		const url = new URL(req.url);
		const relay = url.origin === this.relayOrigin;
		if (!relay && url.origin !== GITHUB_API_ORIGIN) {
			throw new TypeError(`Failed to fetch (the fake GitHub does not serve ${url.origin})`);
		}
		const text = await req.text();
		const headers: Record<string, string> = {};
		req.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
		const auth = /^(?:bearer|token)\s+(\S+)$/i.exec(headers['authorization'] ?? '');
		const match = relay ? null : matchGitHubRequest(req.method, req.url);
		const relayName = relay
			? (Object.entries(SIGN_IN_RELAY).find(([, v]) => v.path === url.pathname)?.[0] ?? null)
			: null;
		const rec: RecordedRequest = {
			seq: this.log.length + 1,
			method: req.method.toUpperCase(),
			url: req.url,
			endpoint: match?.name ?? (relayName as FakeEndpoint | null),
			params: match?.params ?? {},
			query: match?.query ?? Object.fromEntries(url.searchParams),
			headers,
			token: auth?.[1] ?? null,
			body: parseBody(text),
			status: null,
			at: this.clock.now(),
		};
		this.log.push(rec);
		const res = await this.respond(rec, match, relayName, text, opts);
		rec.status = res.logStatus ?? res.status;
		const out = new Headers(res.headers);
		out.set('access-control-allow-origin', '*');
		out.set(
			'access-control-expose-headers',
			'ETag, Link, Location, Retry-After, X-GitHub-OTP, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Used, X-RateLimit-Resource, X-RateLimit-Reset, X-OAuth-Scopes, X-Accepted-OAuth-Scopes, X-Poll-Interval, X-GitHub-Media-Type, X-GitHub-SSO, X-GitHub-Request-Id',
		);
		return new Response([204, 304].includes(res.status) ? null : res.body, {
			status: res.status,
			headers: out,
		});
	}

	private matches(m: Match, rec: RecordedRequest): boolean {
		if (m.endpoint !== undefined && m.endpoint !== rec.endpoint) return false;
		if (m.method !== undefined && m.method.toUpperCase() !== rec.method) return false;
		if (m.repo !== undefined) {
			const full = `${rec.params['owner'] ?? ''}/${rec.params['repo'] ?? ''}`;
			if (full.toLowerCase() !== m.repo.toLowerCase()) return false;
		}
		return true;
	}

	private json(status: number, body: unknown, headers: Record<string, string> = {}) {
		return {
			status,
			body: JSON.stringify(body),
			headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
		};
	}

	private async respond(
		rec: RecordedRequest,
		match: GitHubRequestMatch | null,
		relayName: string | null,
		text: string,
		opts: HandleOptions,
	): Promise<{
		status: number;
		logStatus?: number;
		body: string | null;
		headers: Record<string, string>;
	}> {
		if (rec.method === 'OPTIONS') {
			return {
				status: 204,
				body: null,
				headers: {
					'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE',
					'access-control-allow-headers':
						'Authorization, Content-Type, If-Match, If-Modified-Since, If-None-Match, If-Unmodified-Since, X-GitHub-Media-Type, X-Requested-With, X-GitHub-Api-Version',
					'access-control-max-age': '86400',
				},
			};
		}
		const fail = this.failures.find((f) => f.left > 0 && this.matches(f.spec, rec));
		if (fail && fail.skip-- <= 0) {
			fail.left--;
			const s = fail.spec;
			return this.json(
				s.status,
				s.body ?? {
					message: s.status >= 500 ? 'Server Error' : 'Error',
					documentation_url: 'https://docs.github.com/rest',
				},
				s.headers,
			);
		}
		const hold = this.holds.findIndex((h) => this.matches(h.match, rec));
		if (hold >= 0) {
			const [h] = this.holds.splice(hold, 1);
			h?.arrived();
			await h?.release;
		}

		if (relayName !== null) {
			const b = rec.body;
			const body = typeof b === 'object' && b !== null ? (b as Record<string, unknown>) : {};
			if (rec.method !== 'POST') return this.json(404, { message: 'Not Found' });
			return this.json(
				200,
				relayName === 'ways'
					? { web: this.device.web }
					: relayName === 'deviceCode'
						? this.device.code(body)
						: this.device.token(body),
			);
		}
		if (match === null) return this.json(404, { message: 'Not Found' });
		if (text !== '' && rec.body === text)
			return this.json(400, { message: 'Problems parsing JSON' });

		const token = rec.token === null ? undefined : this.tokens.get(rec.token);
		if (
			!token ||
			token.revoked ||
			(token.expiresAt !== null && this.clock.now() >= token.expiresAt)
		) {
			return this.json(401, {
				message: 'Bad credentials',
				documentation_url: 'https://docs.github.com/rest',
				status: '401',
			});
		}
		const bucket = this.bucket(token.token);
		const rate = (): Record<string, string> => ({
			'x-ratelimit-limit': String(this.rateLimit),
			'x-ratelimit-remaining': String(Math.max(0, this.rateLimit - bucket.used)),
			'x-ratelimit-reset': String(Math.floor(bucket.resetAt / 1000)),
			'x-ratelimit-used': String(bucket.used),
			'x-ratelimit-resource': 'core',
		});
		if (bucket.used >= this.rateLimit) {
			return this.json(
				403,
				{
					message: `API rate limit exceeded for user ID ${this.userId(token.login)}.`,
					documentation_url: 'https://docs.github.com/rest/overview/rate-limits-for-the-rest-api',
				},
				rate(),
			);
		}

		const result: Api = routeApi(this, { match, token, body: rec.body, url: new URL(rec.url) });
		const headers: Record<string, string> = {
			'content-type': 'application/json; charset=utf-8',
			'x-github-media-type': 'github.v3; format=json',
			'x-github-request-id': hex(`request-${rec.seq}`).slice(0, 20).toUpperCase(),
			...result.headers,
		};
		const body = result.body === undefined ? null : JSON.stringify(result.body);
		let status = result.status;
		let out = body;
		if (rec.method === 'GET' && status === 200 && body !== null) {
			const etag = `W/"${createHash('md5').update(body).digest('hex')}"`;
			headers['etag'] = etag;
			headers['cache-control'] = 'private, max-age=60, s-maxage=60';
			headers['vary'] = 'Accept, Authorization, Cookie, X-GitHub-OTP';
			const inm = rec.headers['if-none-match'];
			if (
				inm !== undefined &&
				inm.split(',').some((t) => t.trim().replace(/^W\//, '') === etag.slice(2))
			) {
				status = 304;
				out = null;
			}
		}
		// A 304 does not count against the rate limit.
		if (status !== 304) bucket.used++;
		if (status === 304 && opts.fullBodyFor304) {
			// What the log (and the rate limit) say is the 304; what the browser gets is the body.
			return { status: 200, logStatus: 304, body, headers: { ...headers, ...rate() } };
		}
		return { status, body: out, headers: { ...headers, ...rate() } };
	}
}
