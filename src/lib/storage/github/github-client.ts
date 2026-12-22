// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The GitHub provider and its sign-in, put together (phase-4.md 5, 7.3, 10.1): the one module the
 * app imports, lazily (`import('…/github-client')`), when a plan lives on GitHub or the user opens
 * "Open from GitHub" (T15) or syncs (T7). No first load fetches it (js-sizes.mjs caps the chunk).
 *
 *   const gh = createGitHubClient();
 *   await gh.auth.signInWithToken(token, { keep: 'device' });
 *   const snap = await gh.provider.read(loc);
 *
 * Every request goes through one net.ts instance, whose allowlist is `api.github.com` and the
 * configured relay (config.ts; none in a build without one, so the device flow cannot start).
 *
 * **One client per page.** T7 (sync) and T15 (the sign-in and repository views) must share one
 * `GitHubClient` in a page (a module-level instance made on first use), not make one each: the
 * one-refresh-at-a-time rule, the ETags and the object cache are per client. Across tabs, refreshes
 * are kept apart by a Web Lock (auth.ts), but two clients in one page would each refresh.
 */
import { forgetIssues } from '../../issues/forget';
import { createNet, type Fetch, type NetOptions } from '../net';
import type { CredentialStore } from '../store-types';
import { createGitHubApi, type GitHubApi } from './api';
import { createGitHubAuth, type GitHubAuth } from './auth';
import { githubAppConfig, type GitHubAppConfig } from './config';
import { createCredentialStore } from './credentials';
import { createGitHubListing, type GitHubListing } from './listing';
import { createGitHubProvider, type GitHubProvider } from './provider';
import { createGitHubVersions, type GitHubVersions } from './versions';

export interface GitHubClient {
	/** The app's sign-in configuration; null in a build without one (T10). */
	readonly app: GitHubAppConfig | null;
	readonly auth: GitHubAuth;
	readonly provider: GitHubProvider;
	readonly listing: GitHubListing;
	/** The REST calls, for the issues adapter (lib/issues/github.ts, its own chunk). */
	readonly api: GitHubApi;
	/** A plan's past versions, and new branches (T42). */
	readonly versions: GitHubVersions;
	readonly store: CredentialStore;
}

export interface GitHubClientOptions extends Omit<NetOptions, 'relayOrigin' | 'fetch'> {
	readonly fetch?: Fetch;
	/** Default the build's (config.ts). */
	readonly app?: GitHubAppConfig | null;
	readonly store?: CredentialStore;
	/** For the credential store when `store` is not given, and for the issues a sign-out deletes. */
	readonly indexedDB?: IDBFactory | undefined;
	/** Default `navigator.locks`: refreshes take a lock per account across tabs (auth.ts). */
	readonly locks?: LockManager | null;
	/** How long a refresh waits for another tab's lock (auth.ts); default 15 s. */
	readonly lockTimeoutMs?: number;
}

export function createGitHubClient(o: GitHubClientOptions = {}): GitHubClient {
	const app = o.app === undefined ? githubAppConfig() : o.app;
	const {
		app: _app,
		store: _store,
		indexedDB,
		locks: _locks,
		lockTimeoutMs: _lockTimeoutMs,
		...netOptions
	} = o;
	const net = createNet({ ...netOptions, relayOrigin: app?.relayOrigin ?? null });
	const store = o.store ?? createCredentialStore('indexedDB' in o ? { indexedDB } : {});
	const auth = createGitHubAuth({
		net,
		store,
		app,
		forget: (account) => forgetIssues('indexedDB' in o ? indexedDB : globalThis.indexedDB, account),
		...(o.locks === undefined ? {} : { locks: o.locks }),
		...(o.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: o.lockTimeoutMs }),
		...(o.now ? { now: o.now } : {}),
		...(o.sleep ? { sleep: o.sleep } : {}),
	});
	const api = createGitHubApi(net, auth);
	return {
		app,
		auth,
		store,
		api,
		provider: createGitHubProvider({ api, auth }),
		listing: createGitHubListing(api, store),
		versions: createGitHubVersions(api),
	};
}
