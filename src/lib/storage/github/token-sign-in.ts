// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "Use a token instead" (phase-4.md 7.3 option A, 10.1, 18.2): a fine-grained personal access
 * token, checked before it is kept.
 *
 * - `GET /user` names the account; a 401 there is `invalid` (mistyped, expired or revoked).
 * - `GET /user/repos` lists exactly the repositories a fine-grained token was given, each with
 *   `permissions.push`. That flag is only a **hint**: on GitHub it is likely the user's role in
 *   the repository, not the token's "Contents" permission (T8 review; verify against the real
 *   GitHub at T10 and the device smoke, 18.15).
 * - **The write probe** decides: `POST .../git/blobs` of an empty blob in one repository (the
 *   one asked about, else the first the hint does not call read-only). 201 means the token may
 *   write there; 403 means it may only read. An empty blob is reachable from no commit or ref, so
 *   the probe changes nothing anyone sees (GitHub collects such objects). A fine-grained token's
 *   permissions are the same for every repository it was given, so one probe speaks for all of
 *   them; a classic token's write access follows the user's role, which the hint is. A probe that
 *   cannot answer (an empty repository, 409; a 404) leaves the hint to decide.
 * - The token is **refused**, and nothing is kept, when it reaches no repository, can only read
 *   every one it reaches (by the probe, or the hint when the probe cannot answer), or (with
 *   `repo`) was not given that repository or can only read it. A token that can write and only
 *   reads some repositories by the hint is kept, and those are named (a `read-only` problem that
 *   does not block).
 * - Its `permissions` are kept as null: GitHub reports none for a token.
 * - Its expiry is GitHub's `github-authentication-token-expiration` header when the browser lets
 *   the page read it; it is probably not in GitHub's `Access-Control-Expose-Headers`, so it is
 *   usually null (verify on the real site, T10).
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

/**
 * The write probe (module comment): true when the token may write `repo`, false when GitHub
 * refuses (403), null when the probe cannot tell (an empty repository, a 404).
 */
export async function probeWrite(
	api: GitHubApi,
	token: string,
	repo: string,
	signal?: AbortSignal,
): Promise<boolean | null> {
	const [owner = '', name = ''] = repo.split('/');
	const r = await api.call('createBlob', {
		who: { token },
		params: { owner, repo: name },
		body: { content: '', encoding: 'base64' },
		allow: [403, 404, 409],
		...(signal ? { signal } : {}),
	});
	if (r.ok) return true;
	return r.status === 403 ? false : null;
}

/** The blocking problem of a token that reaches `repos` by the hint, if any (module comment). */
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
		const hint = blockingProblem(repos, o.repo);
		if (hint && hint.kind !== 'read-only') return { status: 'refused', problems: [hint] };
		const asked = o.repo?.toLowerCase();
		const target = repos.find((r) => r.fullName.toLowerCase() === asked);
		const probed = target?.fullName ?? repos.find((r) => r.canWrite !== false)?.fullName;
		const canWrite = probed === undefined ? null : await probeWrite(api, token, probed, o.signal);
		if (canWrite === false) {
			const all = repos.map((r) => r.fullName).sort();
			const problem: TokenProblem = { kind: 'read-only', repos: target ? [target.fullName] : all };
			return { status: 'refused', problems: [problem] };
		}
		if (hint && canWrite !== true) return { status: 'refused', problems: [hint] };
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
			permissions: null,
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
