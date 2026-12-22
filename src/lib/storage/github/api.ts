// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * GitHub's REST endpoints (endpoints.ts is the only list) over net.ts, for one account or one
 * token (phase-4.md 7.3, 10.1). Lazy, with the provider.
 *
 * - **The token** comes from the credential store through `TokenSource` (auth.ts), which
 *   refreshes an app token before it expires. A 401 asks it once for a newer token (`renew`: a
 *   refresh, or the token another tab refreshed) and tries again; a second 401, or none to try,
 *   is `auth` (endpoints.ts "Statuses"). A call with a bare `token` (sign-in checks) is never
 *   renewed.
 * - **Statuses.** The endpoint's own (`GITHUB_ENDPOINTS[name].ok`) and those the caller `allow`s
 *   come back as a reply; every other one rejects with its `StorageFailure` (errors.ts).
 * - **Shapes.** An ok reply is checked for the fields the provider reads (`fits`), so a reply that
 *   does not fit the contract is `server`, never a crash further on.
 */
import type { Net } from '../net';
import { StorageFailure, storageError } from '../types';
import {
	GITHUB_ENDPOINTS,
	githubUrl,
	type EndpointParams,
	type EndpointQuery,
	type GitHubEndpointName,
} from './endpoints';
import { isSha, shapeFailure, statusFailure } from './errors';
import type { GitHubBody, GitHubResponse } from './schemas';

/** Where an account's token comes from (auth.ts). */
export interface TokenSource {
	/** A token to use now (an app token is refreshed first when it is due); null when signed out. */
	token(account: string, signal?: AbortSignal): Promise<string | null>;
	/** After a 401 for `used`: a newer token (refreshed once), or null when there is none. */
	renew(account: string, used: string, signal?: AbortSignal): Promise<string | null>;
}

/** Whose call: a stored account, or a token being checked before it is stored. */
export type Who = { readonly account: string } | { readonly token: string };

export interface CallOptions<N extends GitHubEndpointName> {
	readonly who: Who;
	readonly params: EndpointParams<N>;
	readonly query?: Partial<Readonly<Record<EndpointQuery<N>, string>>>;
	readonly body?: GitHubBody<N>;
	/** `If-None-Match` (the `ref` endpoint, endpoints.ts "Conditional head"). */
	readonly etag?: string | null;
	readonly fresh?: boolean;
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
	/** Sent once: the server may have carried it out before its answer was lost. */
	readonly once?: boolean;
	/** Statuses besides the endpoint's ok ones that resolve as a reply. */
	readonly allow?: readonly number[];
}

export type Reply<N extends GitHubEndpointName> =
	| {
			readonly ok: true;
			readonly status: number;
			readonly headers: Headers;
			readonly data: GitHubResponse<N>;
	  }
	| { readonly ok: false; readonly status: number; readonly headers: Headers; readonly data: null };

/** The endpoints `list` reads to the end. */
export type ListEndpoint =
	'installations' | 'installationRepos' | 'userRepos' | 'branches' | 'assignees' | 'labels';

export interface GitHubApi {
	call<N extends GitHubEndpointName>(name: N, o: CallOptions<N>): Promise<Reply<N>>;
	/** Every page of a list endpoint (`per_page` 100, the next page while one is full). */
	list<N extends ListEndpoint, T>(
		name: N,
		o: Omit<CallOptions<N>, 'query' | 'allow'>,
		items: (data: GitHubResponse<N>) => readonly T[],
	): Promise<T[]>;
}

/** The most pages a list reads (10,000 items): a guard, not a limit anyone meets. */
export const MAX_PAGES = 100;

const rec = (v: unknown): Record<string, unknown> | null =>
	typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const sha = (v: unknown, key: string): boolean => isSha(rec(v)?.[key]);

/** Whether an ok reply of `name` has the fields the provider reads (module comment). */
export function fits(name: GitHubEndpointName, json: unknown): boolean {
	const o = rec(json);
	switch (name) {
		case 'user':
			return typeof o?.['id'] === 'number' && typeof o['login'] === 'string';
		case 'installations':
			return Array.isArray(o?.['installations']);
		case 'installationRepos':
			return Array.isArray(o?.['repositories']);
		case 'userRepos':
		case 'branches':
		case 'commits':
		case 'issues':
		case 'assignees':
		case 'labels':
		case 'addLabels':
		case 'removeLabel':
			return Array.isArray(json);
		case 'repo':
			return typeof o?.['private'] === 'boolean' && typeof o['has_issues'] === 'boolean';
		case 'createIssue':
		case 'updateIssue':
		case 'issue':
		case 'addAssignees':
		case 'removeAssignees':
			return typeof o?.['number'] === 'number' && typeof o['title'] === 'string';
		case 'createLabel':
			return typeof o?.['name'] === 'string';
		case 'ref':
		case 'createRef':
		case 'updateRef':
			return sha(o?.['object'], 'sha');
		case 'commit':
			return isSha(o?.['sha']) && sha(o?.['tree'], 'sha');
		case 'tree':
			return isSha(o?.['sha']) && typeof o?.['truncated'] === 'boolean' && Array.isArray(o['tree']);
		case 'blob':
			return typeof o?.['content'] === 'string';
		case 'createBlob':
		case 'createTree':
		case 'createCommit':
			return isSha(o?.['sha']);
	}
}

export function createGitHubApi(net: Net, tokens: TokenSource): GitHubApi {
	async function call<N extends GitHubEndpointName>(name: N, o: CallOptions<N>): Promise<Reply<N>> {
		const e = GITHUB_ENDPOINTS[name];
		const url = githubUrl(name, o.params, o.query ?? {});
		let token = 'token' in o.who ? o.who.token : await tokens.token(o.who.account, o.signal);
		if (token === null) throw new StorageFailure(storageError('auth', 'github: signed out'));
		const send = (t: string) =>
			net.send({
				url,
				method: e.method,
				token: t,
				...(o.body === undefined || o.body === null ? {} : { body: o.body }),
				...(o.etag ? { headers: { 'if-none-match': o.etag } } : {}),
				...(o.fresh ? { fresh: true } : {}),
				...(o.signal ? { signal: o.signal } : {}),
				...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
				...(o.once ? { retries: 0 } : {}),
			});
		let res = await send(token);
		if (res.status === 401 && 'account' in o.who) {
			const next = await tokens.renew(o.who.account, token, o.signal);
			if (next !== null && next !== token) {
				token = next;
				res = await send(token);
			}
		}
		const okStatuses: readonly number[] = e.ok;
		if (okStatuses.includes(res.status)) {
			if (!fits(name, res.json)) throw shapeFailure(name, 'the fields it needs');
			return {
				ok: true,
				status: res.status,
				headers: res.headers,
				data: res.json as GitHubResponse<N>,
			};
		}
		if (o.allow?.includes(res.status)) {
			return { ok: false, status: res.status, headers: res.headers, data: null };
		}
		throw statusFailure(name, res.status, res.headers);
	}

	async function list<N extends ListEndpoint, T>(
		name: N,
		o: Omit<CallOptions<N>, 'query' | 'allow'>,
		items: (data: GitHubResponse<N>) => readonly T[],
	): Promise<T[]> {
		const out: T[] = [];
		for (let page = 1; page <= MAX_PAGES; page++) {
			const query = { per_page: '100', page: String(page) } as Partial<
				Readonly<Record<EndpointQuery<N>, string>>
			>;
			const r = await call(name, { ...o, query });
			if (!r.ok) break;
			const got = items(r.data);
			out.push(...got);
			if (got.length < 100) break;
		}
		return out;
	}

	return { call, list };
}
