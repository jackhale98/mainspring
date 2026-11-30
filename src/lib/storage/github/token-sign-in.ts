// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "Use a token instead" (phase-4.md 7.3 option A, 10.1, 18.2): a fine-grained personal access
 * token, checked before it is kept.
 *
 * - `GET /user` names the account; a 401 there is `invalid` (mistyped, expired or revoked).
 * - `GET /user/repos` lists exactly the repositories a fine-grained token was given, each with
 *   `permissions.push`. The token is **refused**, and nothing is kept, when it reaches no
 *   repository, can only read every one it reaches, or (with `repo`) was not given that
 *   repository or can only read it. A token that can write some repositories and only read others
 *   is kept, and those are named (a `read-only` problem that does not block).
 * - Its expiry is GitHub's `github-authentication-token-expiration` header, when sent.
 * - The problems are data (`TokenProblem`); strings-github.ts words them, naming the setting to
 *   change on GitHub ("Repository access", "Contents: Read and write").
 */
import type { AccountInfo, CredentialStore, GitHubCredential } from '../store-types';
import { isStorageFailure, type StorageError } from '../types';
import type { GitHubApi } from './api';
import { repoChoice, type RepoChoice } from './listing';

/** What a token cannot do, said in plain words by strings-github.ts. */
export type TokenProblem =
	/** GitHub does not take it: mistyped, expired or revoked. */
	| { readonly kind: 'invalid' }
	/** It was given no repository ("Repository access"). */
	| { readonly kind: 'no-repositories' }
	/** It may read these but not write them ("Contents: Read and write"). */
	| { readonly kind: 'read-only'; readonly repos: readonly string[] }
	/** The repository asked about is not among those it was given. */
	| { readonly kind: 'not-this-repository'; readonly repo: string };

export type TokenSignIn =
	| {
			readonly status: 'signed-in';
			readonly account: AccountInfo;
			readonly repos: readonly RepoChoice[];
			/** Not blocking: repositories it can only read. */
			readonly problems: readonly TokenProblem[];
	  }
	| { readonly status: 'refused'; readonly problems: readonly TokenProblem[] }
	| { readonly status: 'failed'; readonly error: StorageError };

export interface TokenSignInOptions {
	readonly keep: 'device' | 'session';
	/** `owner/name`: the token must be able to write it. */
	readonly repo?: string;
	readonly signal?: AbortSignal;
}

/** `github-authentication-token-expiration` ("2026-12-01 00:00:00 UTC") as ms; null if absent. */
export function tokenExpiry(h: Headers): number | null {
	const v = h.get('github-authentication-token-expiration');
	if (v === null) return null;
	const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})\s*(UTC|[+-]\d{4})?$/.exec(v.trim());
	if (!m) return null;
	const z = m[3];
	const zone = z === undefined || z === 'UTC' ? 'Z' : `${z.slice(0, 3)}:${z.slice(3)}`;
	const at = Date.parse(`${m[1]}T${m[2]}${zone}`);
	return Number.isNaN(at) ? null : at;
}

/** The blocking problem of a token that reaches `repos`, if any (module comment). */
export function blockingProblem(
	repos: readonly RepoChoice[],
	asked: string | undefined,
): TokenProblem | null {
	if (asked !== undefined) {
		const target = repos.find((r) => r.fullName.toLowerCase() === asked.toLowerCase());
		if (!target) return { kind: 'not-this-repository', repo: asked };
		return target.canWrite === false ? { kind: 'read-only', repos: [target.fullName] } : null;
	}
	if (repos.length === 0) return { kind: 'no-repositories' };
	const readOnly = repos
		.filter((r) => r.canWrite === false)
		.map((r) => r.fullName)
		.sort();
	return readOnly.length === repos.length ? { kind: 'read-only', repos: readOnly } : null;
}

export async function signInWithToken(
	api: GitHubApi,
	store: CredentialStore,
	raw: string,
	o: TokenSignInOptions,
): Promise<TokenSignIn> {
	const token = raw.trim();
	if (!/^[\x21-\x7e]{1,255}$/.test(token)) {
		return { status: 'refused', problems: [{ kind: 'invalid' }] };
	}
	const signal = o.signal ? { signal: o.signal } : {};
	try {
		const user = await api.call('user', { who: { token }, params: {}, allow: [401], ...signal });
		if (!user.ok) return { status: 'refused', problems: [{ kind: 'invalid' }] };
		const repos = (
			await api.list('userRepos', { who: { token }, params: {}, ...signal }, (d) =>
				d.map(repoChoice),
			)
		).filter((r): r is RepoChoice => r !== null);
		const blocking = blockingProblem(repos, o.repo);
		if (blocking) return { status: 'refused', problems: [blocking] };
		const readOnly = repos
			.filter((r) => r.canWrite === false)
			.map((r) => r.fullName)
			.sort();
		const c: GitHubCredential = {
			account: String(user.data.id),
			login: user.data.login,
			kind: 'token',
			token,
			refreshToken: null,
			expiresAt: tokenExpiry(user.headers),
			refreshExpiresAt: null,
			permissions: { contents: 'write', metadata: 'read' },
		};
		await store.put(c, o.keep);
		return {
			status: 'signed-in',
			account: {
				account: c.account,
				login: c.login,
				kind: c.kind,
				expiresAt: c.expiresAt,
				keep: o.keep,
			},
			repos,
			problems:
				readOnly.length > 0 && o.repo === undefined ? [{ kind: 'read-only', repos: readOnly }] : [],
		};
	} catch (e) {
		if (o.signal?.aborted) throw o.signal.reason;
		if (isStorageFailure(e)) return { status: 'failed', error: e.error };
		throw e;
	}
}
