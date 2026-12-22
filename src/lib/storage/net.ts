// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The one fetch wrapper of the providers (phase-4.md 7.3, 10.1; ADR-0019 #2, #3): every GitHub
 * call and every sign-in call goes through `createNet(...).send`, on the main thread (so Playwright
 * can route it, 13.3). Lazy: only the GitHub provider imports it.
 *
 * - **Hosts** (10.1). A request goes to `https://api.github.com` (`GITHUB_API_ORIGIN`) or to the
 *   configured sign-in relay's origin, nowhere else: any other URL, a URL with a user name or
 *   password, a token for any host but `api.github.com`, and an `Authorization` header given by
 *   hand are refused in code (`NetRefused`, thrown before anything is sent: a bug, never the
 *   network's answer). The token is put in the header here and only here.
 * - **No token leaves in a URL, a log, an error or a redirect.** Tokens travel in the
 *   `Authorization` header only. Redirects are not followed (`redirect: 'manual'`): a moved
 *   repository answers 301, and following it could carry the header elsewhere; it is `not-found`.
 *   `log` gets one line per attempt (method, path, status), never a header, query or body. Every
 *   error this module makes has a fixed message, and a fetch failure's own error (whose text a
 *   browser may fill with the URL) is not kept as a `cause`: only its name is.
 * - **Offline.** `navigator.onLine === false` fails at once as `offline`, without a request; a fetch
 *   that rejects (a `TypeError`) is `offline` too, at once (the sync queue has its own backoff,
 *   7.3). A request that takes longer than `timeoutMs` is aborted and tried again; the last one
 *   that times out is `offline` (`net: timeout`).
 * - **Retries** (13.1). A 5xx is tried again after 1 s, 2 s, then 4 s (plus up to a quarter more,
 *   at random), honouring a `retry-after` that is not longer than `maxWaitMs`; then `server`.
 *   GitHub's **secondary** rate limit (403 or 429 with `retry-after`, a 429 without it, or a 403
 *   whose message names a secondary rate limit) waits `retry-after` (60 s when absent, as GitHub
 *   asks) and tries again while the waits of the call stay within `maxWaitMs` in all; past that it
 *   is `rate-limited` with `retryAfterMs`. A request with `retries: 0` is sent once (a refresh). The **primary** limit (403 or 429 with `x-ratelimit-remaining: 0` and no
 *   `retry-after`) is never waited for here: it is `rate-limited` at once, `retryAfterMs` from
 *   `x-ratelimit-reset`. A retried POST or PATCH is safe on GitHub's Git Data API: blobs and trees
 *   are named by their content, a second commit object is an orphan, and a ref update to the same
 *   SHA is a fast-forward of zero.
 * - **Everything else is the caller's.** Any other status (2xx, 304, 4xx) is returned with its
 *   JSON (github/errors.ts maps the 4xx; a 401 is the caller's to refresh).
 * - **Abort.** A request whose `signal` aborts rejects with `signal.reason`, during a wait too.
 */
import { GITHUB_ACCEPT, GITHUB_API_ORIGIN, GITHUB_API_VERSION } from './github/endpoints';
import { StorageFailure, storageError } from './types';

export type NetMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface NetRequest {
	readonly url: string;
	readonly method: NetMethod;
	/** A bearer token: `api.github.com` only (module comment). */
	readonly token?: string | null;
	/** More headers (lower-case names); never `authorization`. */
	readonly headers?: Readonly<Record<string, string>>;
	/** A JSON body. */
	readonly body?: unknown;
	readonly signal?: AbortSignal;
	/** Past the HTTP cache (`cache: 'no-store'`): the branch head must be the server's now. */
	readonly fresh?: boolean;
	/** Per attempt; default `NET_TIMEOUT_MS`. */
	readonly timeoutMs?: number;
	/**
	 * Tries after the first; default the instance's. 0 for a call that must not be sent twice: a
	 * token refresh, which GitHub may have carried out (rotating the token) before the answer was
	 * lost.
	 */
	readonly retries?: number;
}

export interface NetResponse {
	readonly status: number;
	readonly headers: Headers;
	/** The parsed JSON body; null when it is empty or not JSON. */
	readonly json: unknown;
}

export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface NetOptions {
	readonly fetch?: Fetch;
	/** The sign-in relay's origin (`https://…`), or null when none is configured (T10). */
	readonly relayOrigin?: string | null;
	readonly now?: () => number;
	/** Waits `ms`, rejecting with `signal.reason` once it aborts. */
	readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
	/** Default `navigator.onLine` (true where there is no `navigator`). */
	readonly online?: () => boolean;
	readonly random?: () => number;
	/** Tries after the first, for a 5xx, a timeout or a secondary limit; default 3. */
	readonly retries?: number;
	/** The longest wait this module takes itself (`retry-after`); default 60 s. */
	readonly maxWaitMs?: number;
	readonly timeoutMs?: number;
	/** One line per attempt (module comment). */
	readonly log?: (line: string) => void;
}

export interface Net {
	/** The configured relay origin, or null. */
	readonly relayOrigin: string | null;
	/** Sends one request (module comment); rejects with `StorageFailure` or `NetRefused`. */
	send(req: NetRequest): Promise<NetResponse>;
}

/** A request this module will not send (module comment, "Hosts"): a bug in the caller. */
export class NetRefused extends Error {
	constructor(why: string) {
		super(`net: refused (${why})`);
		this.name = 'NetRefused';
	}
}

export const NET_TIMEOUT_MS = 30_000;
/** What a token may be made of: printable ASCII, no space (GitHub's tokens are). */
const TOKEN_SHAPE = /^[\x21-\x7e]{1,1024}$/;
const BACKOFF_MS = 1000;
const SECONDARY_DEFAULT_MS = 60_000;

/** Whether `origin` is an https origin a relay may have (no path, user, query or fragment). */
export function isRelayOrigin(origin: string): boolean {
	try {
		const u = new URL(origin);
		return u.protocol === 'https:' && u.origin === origin && u.username === '' && u.password === '';
	} catch {
		return false;
	}
}

/** Waits `ms`; rejects with `signal.reason` once `signal` aborts. */
export function sleeper(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const done = (): void => {
			signal?.removeEventListener('abort', stop);
			resolve();
		};
		const t = setTimeout(done, ms);
		const stop = (): void => {
			clearTimeout(t);
			reject(signal?.reason);
		};
		signal?.addEventListener('abort', stop, { once: true });
	});
}

function onLine(): boolean {
	const n = (globalThis as { navigator?: { onLine?: unknown } }).navigator;
	return n?.onLine !== false;
}

const fail = (
	kind: 'offline' | 'server' | 'rate-limited' | 'not-found',
	detail: string,
	ms?: number,
) => new StorageFailure(storageError(kind, detail, ms ?? null));

/** Seconds of a `retry-after` header (delta seconds; an HTTP date is read too), as ms; or null. */
function retryAfter(h: Headers, now: number): number | null {
	const v = h.get('retry-after');
	if (v === null) return null;
	if (/^\d+$/.test(v.trim())) return Number(v.trim()) * 1000;
	const at = Date.parse(v);
	return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** What a 403 or 429 is (module comment, "Retries"): not a limit, a secondary one, or the primary. */
function limitOf(
	status: number,
	h: Headers,
	json: unknown,
	now: number,
): { kind: 'secondary' | 'primary'; ms: number } | null {
	if (status !== 403 && status !== 429) return null;
	const after = retryAfter(h, now);
	if (after !== null) return { kind: 'secondary', ms: after };
	const reset = Number(h.get('x-ratelimit-reset'));
	if (h.get('x-ratelimit-remaining') === '0') {
		return {
			kind: 'primary',
			ms: Number.isFinite(reset) ? Math.max(0, reset * 1000 - now) : SECONDARY_DEFAULT_MS,
		};
	}
	const message = (json as { message?: unknown } | null)?.message;
	if (status === 429 || (typeof message === 'string' && /secondary rate limit/i.test(message))) {
		return { kind: 'secondary', ms: SECONDARY_DEFAULT_MS };
	}
	return null;
}

async function bodyOf(res: Response): Promise<unknown> {
	const text = await res.text();
	if (text === '') return null;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return null;
	}
}

/**
 * `p`, or `signal.reason` once `signal` aborts: a fetch that does not watch its signal (a stand-in
 * in a test, a stalled body) still ends at the timeout or the caller's abort.
 */
function raced<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		if (signal.aborted) return reject(signal.reason);
		const stop = (): void => reject(signal.reason);
		signal.addEventListener('abort', stop, { once: true });
		p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
	});
}

/** One signal that aborts when `outer` does or `ms` pass; `timedOut` tells which. */
function attemptSignal(outer: AbortSignal | undefined, ms: number) {
	const c = new AbortController();
	let timedOut = false;
	const t = setTimeout(() => {
		timedOut = true;
		c.abort(new DOMException('timeout', 'TimeoutError'));
	}, ms);
	const follow = (): void => c.abort(outer?.reason);
	if (outer?.aborted) follow();
	else outer?.addEventListener('abort', follow, { once: true });
	return {
		signal: c.signal,
		timedOut: () => timedOut,
		done: () => {
			clearTimeout(t);
			outer?.removeEventListener('abort', follow);
		},
	};
}

export function createNet(o: NetOptions = {}): Net {
	const doFetch: Fetch = o.fetch ?? ((i, init) => globalThis.fetch(i, init));
	const relay = o.relayOrigin ?? null;
	if (relay !== null && !isRelayOrigin(relay)) throw new NetRefused('relay origin');
	const now = o.now ?? Date.now;
	const sleep = o.sleep ?? sleeper;
	const online = o.online ?? onLine;
	const random = o.random ?? Math.random;
	const retries = o.retries ?? 3;
	const maxWait = o.maxWaitMs ?? 60_000;
	const log = o.log ?? null;

	/** The headers of one request, after the host checks (module comment). */
	function headersFor(req: NetRequest, toApi: boolean): Headers {
		const h = new Headers();
		for (const [k, v] of Object.entries(req.headers ?? {})) {
			if (k.toLowerCase() === 'authorization') throw new NetRefused('authorization header');
			h.set(k, v);
		}
		if (toApi) {
			if (!h.has('accept')) h.set('accept', GITHUB_ACCEPT);
			h.set('x-github-api-version', GITHUB_API_VERSION);
			// A header with a bad value throws an error that quotes the value: check it first.
			if (req.token && !TOKEN_SHAPE.test(req.token)) throw new NetRefused('token shape');
			if (req.token) h.set('authorization', `Bearer ${req.token}`);
		} else if (!h.has('accept')) h.set('accept', 'application/json');
		if (req.body !== undefined) h.set('content-type', 'application/json');
		return h;
	}

	async function send(req: NetRequest): Promise<NetResponse> {
		let u: URL;
		try {
			u = new URL(req.url);
		} catch {
			throw new NetRefused('not a URL');
		}
		if (u.username !== '' || u.password !== '') throw new NetRefused('credentials in the URL');
		const toApi = u.origin === GITHUB_API_ORIGIN;
		if (!toApi && (relay === null || u.origin !== relay)) throw new NetRefused('host');
		if (!toApi && req.token) throw new NetRefused('token to the relay');
		const headers = headersFor(req, toApi);
		const body = req.body === undefined ? undefined : JSON.stringify(req.body);
		const where = `${req.method} ${u.pathname}`;
		const signal = req.signal;

		const tries = req.retries ?? retries;
		let waited = 0; // secondary-limit waits so far: at most `maxWait` in all
		for (let attempt = 0; ; attempt++) {
			if (signal?.aborted) throw signal.reason;
			if (!online()) throw fail('offline', 'net: offline');
			const a = attemptSignal(signal, req.timeoutMs ?? o.timeoutMs ?? NET_TIMEOUT_MS);
			let res: Response;
			let json: unknown;
			try {
				const sent = doFetch(u.href, {
					method: req.method,
					headers,
					...(body === undefined ? {} : { body }),
					signal: a.signal,
					cache: req.fresh ? 'no-store' : 'default',
					credentials: 'omit',
					redirect: 'manual',
					referrerPolicy: 'no-referrer',
				});
				res = await raced(sent, a.signal);
				json = await raced(bodyOf(res), a.signal);
			} catch (e) {
				if (signal?.aborted) throw signal.reason;
				const timedOut = a.timedOut();
				log?.(`${where} ${timedOut ? 'timeout' : 'network error'}`);
				if (!timedOut) {
					const f = fail('offline', 'net: network error');
					Object.defineProperty(f, 'cause', {
						value: { name: (e as Error | null)?.name ?? 'Error' },
					});
					throw f;
				}
				if (attempt >= tries) throw fail('offline', 'net: timeout');
				await sleep(backoff(attempt), signal);
				continue;
			} finally {
				a.done();
			}
			log?.(`${where} ${res.status}`);
			if (
				res.type === 'opaqueredirect' ||
				(res.status >= 300 && res.status < 400 && res.status !== 304)
			) {
				throw fail('not-found', 'net: redirect');
			}
			const t = now();
			if (res.status >= 500) {
				const after = retryAfter(res.headers, t);
				if (attempt >= tries || (after !== null && after > maxWait)) {
					throw fail('server', `net: ${res.status}`, after ?? undefined);
				}
				await sleep(Math.max(after ?? 0, backoff(attempt)), signal);
				continue;
			}
			const limit = limitOf(res.status, res.headers, json, t);
			if (limit?.kind === 'primary') throw fail('rate-limited', 'net: rate limit', limit.ms);
			if (limit?.kind === 'secondary') {
				if (attempt >= tries || waited + limit.ms > maxWait) {
					throw fail('rate-limited', 'net: secondary rate limit', limit.ms);
				}
				waited += limit.ms;
				await sleep(limit.ms, signal);
				continue;
			}
			return { status: res.status, headers: res.headers, json };
		}
	}

	function backoff(attempt: number): number {
		return BACKOFF_MS * 2 ** attempt * (1 + random() / 4);
	}

	return { relayOrigin: relay, send };
}
