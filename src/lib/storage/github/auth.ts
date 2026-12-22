// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Signing in to GitHub (phase-4.md 7.3, 10.1, 18.2; ADR-0019 #2): "Use a token instead"
 * (token-sign-in.ts), the GitHub App's web flow (web-flow.ts) and device flow (device-flow.ts), and the tokens the API uses,
 * with app tokens refreshed. Credentials go only to the `CredentialStore` (credentials.ts);
 * `accounts()` gives no token. Lazy, with the provider.
 *
 * - **Refresh** (`token`, `renew`, api.ts). An app token is refreshed `REFRESH_MARGIN_MS` before
 *   it expires, and once after a 401. The new refresh token replaces the old one (GitHub rotates
 *   it) and is kept where the old one was (device or session). The relay call is sent once
 *   (`retries: 0`): GitHub may have rotated the token before an answer was lost, and the same call
 *   again could only be refused. A refresh is never aborted by a caller (cut off after GitHub
 *   rotated the token, it would lose it).
 * - **One refresh per account, across tabs** (T8 review item 1). Every tab of this browser shares
 *   the credential record, and GitHub refuses a rotated refresh token, so two tabs refreshing at
 *   once (a laptop waking with two tabs open) would refuse each other. The refresh runs under the
 *   Web Lock `REFRESH_LOCK + account` (one at a time in this page too). Inside it the record is read
 *   again: a token that changed since the caller read it is another tab's refresh, and is used.
 *   `bad_refresh_token` (spent or expired) inside the lock means no tab is storing a newer record,
 *   so the sign-in is gone and the record is deleted, but only if it is still the one that failed.
 *   Without Web Locks nothing is deleted: the account needs a new sign-in (`token` null once the
 *   access token expires, `usable` false) until the stored refresh token changes, so a record
 *   another tab stored meanwhile is never lost. Offline, a token that has not expired yet is still
 *   used; an expired one is `offline`. A pasted token is never refreshed: a 401 is `auth`.
 * - **A refresh stores only what it read** (T8 re-check A). It keeps the record where it was
 *   (device or session, read with it at the start, never defaulting to the device), and after
 *   GitHub answers it reads the record again: gone (signed out), or with another refresh token
 *   (signed in again), and nothing is stored.
 * - **A frozen tab** (a suspended phone tab) may hold the lock: a refresh or a sign-out waits at
 *   most `REFRESH_LOCK_TIMEOUT_MS` for it. A refresh then takes a token that tab stored meanwhile,
 *   else fails as `offline` (try again later); a sign-out removes the record anyway.
 * - **`usable`** answers from what is stored, without the network: a token that has not expired
 *   (a pasted token without a known expiry too), or an app token that can still be refreshed (a
 *   refresh token that has not expired and was not refused, and a relay to refresh through).
 * - **Sign out** deletes the record (memory and IndexedDB) under the same lock, so a refresh in
 *   flight in any tab finishes first and cannot store the account back; without Web Locks the
 *   page marks the account first, and its own refresh then stores nothing (or removes what it
 *   stored at the same moment). Revoking the app is the user's, on GitHub
 *   (`GITHUB_APP_SETTINGS_URL`, 10.1).
 * - **What else is kept for an account** (its issues, phase-5.md 7) goes with the record: `forget` is
 *   called after a sign-out, and after a spent sign-in was deleted, since that account is in no list
 *   any more to sign out of. Its failure changes nothing: the account is signed out.
 */
import { sleeper, type Net } from '../net';
import type { AccountInfo, CredentialStore, GitHubCredential } from '../store-types';
import { isStorageFailure } from '../types';
import { createGitHubApi, type TokenSource } from './api';
import type { GitHubAppConfig } from './config';
import { startDeviceFlow, type DeviceFlow } from './device-flow';
import { expiries, failure, relayCall, tokenReply } from './relay';
import {
	finishWebFlow,
	startWebFlow,
	webFlowReady,
	type WebFinish,
	type WebOutcome,
	type WebStart,
	type WebStartOptions,
} from './web-flow';
import { signInWithToken, type TokenSignIn, type TokenSignInOptions } from './token-sign-in';

export type { DeviceFlow, DeviceOutcome, DeviceWait } from './device-flow';
export type { WebFinish, WebOutcome, WebStart, WebStartOptions } from './web-flow';
export type { TokenProblem, TokenSignIn, TokenSignInOptions } from './token-sign-in';

/** The Web Lock a refresh of one account holds, in every tab (`<name><account>`). */
export const REFRESH_LOCK = 'mainspring-github-refresh:';
/** The longest a refresh or a sign-out waits for another tab's lock (a frozen tab may hold it). */
export const REFRESH_LOCK_TIMEOUT_MS = 15_000;
/** Refresh an app token this long before it expires. */
export const REFRESH_MARGIN_MS = 5 * 60_000;
/** Where a user reviews and revokes the app's access (10.1). */
export const GITHUB_APP_SETTINGS_URL = 'https://github.com/settings/apps/authorizations';

export interface GitHubAuth extends TokenSource {
	/** Whether the device flow can start (a relay is configured, config.ts). */
	readonly deviceFlow: boolean;
	signInWithToken(token: string, o: TokenSignInOptions): Promise<TokenSignIn>;
	/** Asks the relay for a code; rejects with `StorageFailure` (`unsupported` without a relay). */
	startDeviceFlow(signal?: AbortSignal): Promise<DeviceFlow>;
	/** Whether the web flow can be used: the relay holds the client secret (web-flow.ts). */
	webFlow(): Promise<boolean>;
	startWebFlow(o: WebStartOptions): Promise<WebStart>;
	finishWebFlow(o: WebFinish): Promise<WebOutcome>;
	/** Whether the stored credential works without signing in again (module comment). */
	usable(account: string): Promise<boolean>;
	signOut(account: string): Promise<void>;
	accounts(): Promise<readonly AccountInfo[]>;
}

export interface AuthOptions {
	readonly net: Net;
	readonly store: CredentialStore;
	readonly app: GitHubAppConfig | null;
	readonly now?: () => number;
	readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
	/** Default `navigator.locks`; null for a browser without Web Locks (module comment). */
	readonly locks?: LockManager | null;
	/** How long a refresh or a sign-out waits for another tab's lock; default 15 s. */
	readonly lockTimeoutMs?: number;
	/** Deletes what else this browser keeps for an account that is signed out (module comment). */
	readonly forget?: (account: string) => Promise<void>;
}

/** `p`, but rejecting with `signal.reason` once `signal` aborts (`p` itself goes on). */
function until<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return p;
	return new Promise<T>((resolve, reject) => {
		if (signal.aborted) return reject(signal.reason);
		const stop = (): void => reject(signal.reason);
		signal.addEventListener('abort', stop, { once: true });
		p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
	});
}

export function createGitHubAuth(o: AuthOptions): GitHubAuth {
	const { net, store, app } = o;
	const now = o.now ?? Date.now;
	const sleep = o.sleep ?? sleeper;
	const locks = o.locks === undefined ? (globalThis.navigator?.locks ?? null) : o.locks;
	const refreshing = new Map<string, Promise<string | null>>();
	/** Accounts whose stored refresh token GitHub refused, without Web Locks: account -> it. */
	const spent = new Map<string, string>();

	const lockTimeoutMs = o.lockTimeoutMs ?? REFRESH_LOCK_TIMEOUT_MS;
	/** How many times each account was signed out in this page (module comment, "Sign out"). */
	const signOuts = new Map<string, number>();
	const outs = (account: string): number => signOuts.get(account) ?? 0;

	/**
	 * `f` under the account's lock (every tab), waiting at most `lockTimeoutMs` for it; `timedOut`
	 * when another tab held it all that time. Without Web Locks `f` runs at once.
	 */
	async function underLock<T>(
		account: string,
		f: () => Promise<T>,
	): Promise<{ readonly value: T } | 'timedOut'> {
		if (!locks) return { value: await f() };
		const wait = new AbortController();
		const t = setTimeout(
			() => wait.abort(new DOMException('timeout', 'TimeoutError')),
			lockTimeoutMs,
		);
		let granted = false;
		try {
			const value = (await locks.request(
				`${REFRESH_LOCK}${account}`,
				{ signal: wait.signal },
				() => {
					granted = true;
					clearTimeout(t);
					return f();
				},
			)) as T;
			return { value };
		} catch (e) {
			if (!granted && wait.signal.aborted) return 'timedOut';
			throw e;
		} finally {
			clearTimeout(t);
		}
	}

	const forget = async (account: string): Promise<void> => {
		await o.forget?.(account).catch(() => undefined);
	};

	/** The refresh itself, under the account's lock where there is one (module comment). */
	async function refreshLocked(account: string, from: GitHubCredential): Promise<string | null> {
		const signedOutBefore = outs(account);
		// Where the record is kept now: a refresh never moves it (session stays in memory).
		const keep = (await store.accounts()).find((a) => a.account === account)?.keep;
		const cur = await store.get(account);
		if (!cur || keep === undefined) return null;
		if (cur.token !== from.token) return cur.token; // another tab refreshed meanwhile
		if (cur.kind !== 'app' || cur.refreshToken === null || !app) return null;
		if (spent.get(account) === cur.refreshToken) return null;
		const at = now();
		const reply = tokenReply(
			await relayCall(
				net,
				app,
				'accessToken',
				{ client_id: app.clientId, refresh_token: cur.refreshToken, grant_type: 'refresh_token' },
				undefined,
				{ retries: 0 },
			),
		);
		if ('error' in reply) {
			if (reply.error !== 'bad_refresh_token') {
				throw failure('server', `github: refresh ${reply.error}`);
			}
			const again = await store.get(account);
			if (!again) return null;
			if (again.refreshToken !== cur.refreshToken) return again.token; // rotated elsewhere
			// Under the lock no tab of this browser can be storing a newer record: the refresh token
			// is spent, so the sign-in is gone. Without the lock that cannot be known: keep the record
			// and ask for a sign-in until it changes.
			if (locks) {
				await store.remove(account);
				await forget(account);
			} else spent.set(account, cur.refreshToken);
			return null;
		}
		const e = expiries(reply, at);
		const next: GitHubCredential = {
			...cur,
			token: reply.access_token,
			refreshToken: reply.refresh_token ?? cur.refreshToken,
			expiresAt: e.expiresAt,
			refreshExpiresAt: e.refreshExpiresAt ?? cur.refreshExpiresAt,
		};
		// Signed out, or signed in again, while GitHub answered: store nothing.
		const after = await store.get(account);
		const gone = (): boolean => outs(account) !== signedOutBefore;
		if (!after || after.refreshToken !== cur.refreshToken || gone()) return null;
		await store.put(next, keep);
		if (gone()) {
			await store.remove(account); // a sign-out that came while it was being stored
			return null;
		}
		return next.token;
	}

	/**
	 * One refresh of `account` at a time, in this page and (with Web Locks) in every tab (module
	 * comment); the token, or null when signed out.
	 */
	function refresh(account: string, from: GitHubCredential): Promise<string | null> {
		let p = refreshing.get(account);
		if (!p) {
			const run = async (): Promise<string | null> => {
				const r = await underLock(account, () => refreshLocked(account, from));
				if (r !== 'timedOut') return r.value;
				// Another tab held the lock all along (frozen): take what it stored, else try later.
				const cur = await store.get(account);
				if (cur && cur.token !== from.token) return cur.token;
				throw failure('offline', 'github: refresh lock timed out');
			};
			p = run().finally(() => refreshing.delete(account));
			refreshing.set(account, p);
		}
		return p;
	}

	/** A record whose refresh token GitHub refused (no Web Locks): usable only until it expires. */
	const isSpent = (c: GitHubCredential): boolean => {
		const rt = spent.get(c.account);
		if (rt === undefined) return false;
		if (rt === c.refreshToken) return true;
		spent.delete(c.account); // a new record (another tab, a new sign-in)
		return false;
	};

	const tokens: TokenSource = {
		async token(account, signal) {
			const c = await store.get(account);
			if (!c) return null;
			if (c.kind === 'token' || c.expiresAt === null) return c.token;
			const left = c.expiresAt - now();
			if (isSpent(c)) return left > 0 ? c.token : null;
			if (left > REFRESH_MARGIN_MS) return c.token;
			try {
				const t = await until(refresh(account, c), signal);
				return t ?? (left > 0 && !app ? c.token : null);
			} catch (e) {
				if (signal?.aborted || left <= 0 || !isStorageFailure(e)) throw e;
				return c.token; // offline: the token still works for a while
			}
		},
		async renew(account, used, signal) {
			const c = await store.get(account);
			if (!c) return null;
			if (c.token !== used) return c.token;
			if (c.kind !== 'app') return null;
			return until(refresh(account, c), signal);
		},
	};
	const api = createGitHubApi(net, tokens);
	const deps = { net, api, store, app, now, sleep };

	return {
		...tokens,
		deviceFlow: app !== null,
		signInWithToken: (token, so) => signInWithToken(api, store, token, so),
		startDeviceFlow: (signal) => startDeviceFlow(deps, signal),
		webFlow: () => webFlowReady(net, app),
		startWebFlow: (so) => startWebFlow(app, so),
		finishWebFlow: (so) => finishWebFlow(deps, so),
		async usable(account) {
			const c = await store.get(account).catch(() => null);
			if (!c) return false;
			if (c.expiresAt === null || c.expiresAt > now()) return true;
			if (c.kind === 'token' || isSpent(c)) return false; // nothing to refresh it with
			const refreshable = c.refreshToken !== null && app !== null;
			return refreshable && (c.refreshExpiresAt === null || c.refreshExpiresAt > now());
		},
		async signOut(account) {
			// Marked first: a refresh of this page that answers later stores nothing (no Web Locks).
			signOuts.set(account, outs(account) + 1);
			spent.delete(account);
			const r = await underLock(account, () => store.remove(account));
			if (r === 'timedOut') await store.remove(account); // a frozen tab keeps nobody signed in
			await forget(account);
		},
		accounts: () => store.accounts(),
	};
}
