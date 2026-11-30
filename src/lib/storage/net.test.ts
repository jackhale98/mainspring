// SPDX-License-Identifier: GPL-2.0-or-later
// net.ts (phase-4.md 7.3, 10.1, 13.1) on the fake GitHub: the host allowlist and where a token
// may go, offline and timeouts, retries of 5xx and secondary rate limits on the fake's clock, the
// primary limit as `rate-limited` with its reset, redirects, abort, and no token in any error,
// cause or log line.
import { describe, expect, it } from 'vitest';
import { FakeGitHub } from '../../../tests/fakes/github';
import { GITHUB_API_ORIGIN } from './github/endpoints';
import { createNet, isRelayOrigin, NetRefused, type Fetch, type NetOptions } from './net';
import { isStorageFailure, type StorageError } from './types';

const TOKEN = 'SECRET-net-token-41c2';
const USER = `${GITHUB_API_ORIGIN}/user`;

function setup(o: Partial<NetOptions> = {}) {
	const gh = new FakeGitHub();
	gh.addToken(TOKEN, { login: 'octo' });
	const slept: number[] = [];
	const logs: string[] = [];
	const inits: RequestInit[] = [];
	const fetch: Fetch = (i, init) => {
		inits.push(init ?? {});
		return gh.fetch(i, init);
	};
	const net = createNet({
		fetch,
		relayOrigin: gh.relayOrigin,
		now: () => gh.clock.now(),
		sleep: async (ms, signal) => {
			if (signal?.aborted) throw signal.reason;
			slept.push(ms);
			gh.clock.advance(ms);
		},
		random: () => 0,
		online: () => true,
		log: (l) => logs.push(l),
		...o,
	});
	return { gh, net, slept, logs, inits };
}

/** The rejection of `p`, which must reject. */
async function rejection(p: Promise<unknown>): Promise<unknown> {
	return p.then(
		() => {
			throw new Error('resolved');
		},
		(e: unknown) => e,
	);
}

async function storageErrorOf(p: Promise<unknown>): Promise<StorageError> {
	const e = await rejection(p);
	if (!isStorageFailure(e)) throw new Error(`not a StorageFailure: ${String(e)}`);
	return e.error;
}

/** Nothing about `e` names the token: message, cause, detail, stack. */
function clean(e: unknown): void {
	const seen = JSON.stringify(e, Object.getOwnPropertyNames(e ?? {}));
	expect(seen).not.toContain(TOKEN);
	const err = e as { message?: unknown; cause?: unknown; stack?: unknown };
	expect(String(err.message)).not.toContain(TOKEN);
	expect(JSON.stringify(err.cause ?? null)).not.toContain(TOKEN);
	expect(String(err.stack ?? '')).not.toContain(TOKEN);
}

describe('hosts and tokens (10.1)', () => {
	it('sends the token to api.github.com in the Authorization header, with the API version', async () => {
		const { gh, net, inits } = setup();
		const r = await net.send({ url: USER, method: 'GET', token: TOKEN });
		expect(r.status).toBe(200);
		const rec = gh.requests[0]!;
		expect(rec.token).toBe(TOKEN);
		expect(rec.headers['x-github-api-version']).toBe('2022-11-28');
		expect(rec.headers['accept']).toBe('application/vnd.github+json');
		expect(rec.url).not.toContain(TOKEN);
		expect(inits[0]).toMatchObject({ credentials: 'omit', redirect: 'manual', cache: 'default' });
	});

	it('refuses every other host, before anything is sent', async () => {
		const { gh, net } = setup();
		for (const url of [
			'https://example.org/user',
			'http://api.github.com/user',
			'https://api.github.com.evil.test/user',
			'https://github.com/login/oauth/access_token',
			'not a url',
		]) {
			const e = await rejection(net.send({ url, method: 'GET' }));
			expect(e, url).toBeInstanceOf(NetRefused);
		}
		expect(gh.requests).toHaveLength(0);
	});

	it('never sends a token to the relay, nor a hand-made Authorization header anywhere', async () => {
		const { gh, net } = setup();
		const relay = `${gh.relayOrigin}/github/login/device/code`;
		expect(
			await rejection(net.send({ url: relay, method: 'POST', token: TOKEN, body: {} })),
		).toBeInstanceOf(NetRefused);
		for (const url of [relay, USER]) {
			const e = await rejection(
				net.send({ url, method: 'GET', headers: { Authorization: `Bearer ${TOKEN}` } }),
			);
			expect(e).toBeInstanceOf(NetRefused);
			clean(e);
		}
		expect(
			await rejection(net.send({ url: `https://x:${TOKEN}@api.github.com/user`, method: 'GET' })),
		).toBeInstanceOf(NetRefused);
		expect(gh.requests).toHaveLength(0);
		const ok = await net.send({ url: relay, method: 'POST', body: { client_id: gh.clientId } });
		expect(ok.status).toBe(200);
		expect(gh.requests[0]!.headers['authorization']).toBeUndefined();
	});

	it('refuses a token a header cannot carry, without quoting it', async () => {
		const { gh, net } = setup();
		const odd = `${TOKEN}\nX-Injected: 1`;
		const e = await rejection(net.send({ url: USER, method: 'GET', token: odd }));
		expect(e).toBeInstanceOf(NetRefused);
		clean(e);
		expect(gh.requests).toHaveLength(0);
	});

	it('sends no sign-in call when no relay is configured, and takes only an https origin as one', async () => {
		const { gh, net } = setup({ relayOrigin: null });
		const e = await rejection(
			net.send({ url: `${gh.relayOrigin}/github/login/device/code`, method: 'POST' }),
		);
		expect(e).toBeInstanceOf(NetRefused);
		expect(() => createNet({ relayOrigin: 'http://auth.example' })).toThrow(NetRefused);
		expect(() => createNet({ relayOrigin: 'https://auth.example/path' })).toThrow(NetRefused);
		expect(isRelayOrigin('https://auth.example')).toBe(true);
		expect(isRelayOrigin('https://u:p@auth.example')).toBe(false);
	});
});

describe('offline and timeouts', () => {
	it('is offline at once when the browser says so, without a request', async () => {
		const { gh, net } = setup({ online: () => false });
		expect(await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN }))).toEqual({
			kind: 'offline',
			retryAfterMs: null,
			detail: 'net: offline',
		});
		expect(gh.requests).toHaveLength(0);
	});

	it('is offline when the fetch fails, keeping only the failure name as its cause', async () => {
		const { gh, net } = setup();
		gh.setOffline(true);
		const e = await rejection(net.send({ url: USER, method: 'GET', token: TOKEN }));
		expect(isStorageFailure(e) && e.error.kind).toBe('offline');
		expect((e as Error).cause).toEqual({ name: 'TypeError' });
		clean(e);
	});

	it('tries a request that times out again, then is offline', async () => {
		let calls = 0;
		const hang: Fetch = (_i, init) =>
			new Promise((_res, rej) => {
				calls++;
				init?.signal?.addEventListener('abort', () => rej(init.signal?.reason));
			});
		const { net, slept } = setup({ fetch: hang, timeoutMs: 5, retries: 2 });
		expect(
			(await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN }))).detail,
		).toBe('net: timeout');
		expect(calls).toBe(3);
		expect(slept).toEqual([1000, 2000]);
	});
});

describe('retries and rate limits on the fake clock (13.1)', () => {
	it('tries a 5xx again after 1 s and 2 s, then answers', async () => {
		const { gh, net, slept } = setup();
		gh.failNext({ endpoint: 'user', status: 502, times: 2 });
		expect((await net.send({ url: USER, method: 'GET', token: TOKEN })).status).toBe(200);
		expect(slept).toEqual([1000, 2000]);
		expect(gh.requestsOf('user').map((r) => r.status)).toEqual([502, 502, 200]);
	});

	it('gives up on a 5xx after three tries more: server, with the status', async () => {
		const { gh, net } = setup();
		gh.failNext({ endpoint: 'user', status: 500, times: 9 });
		expect(await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN }))).toEqual({
			kind: 'server',
			retryAfterMs: null,
			detail: 'net: 500',
		});
		expect(gh.requestsOf('user')).toHaveLength(4);
	});

	it('honours a 503 retry-after', async () => {
		const { gh, net, slept } = setup();
		gh.failNext({ endpoint: 'user', status: 503, headers: { 'retry-after': '7' } });
		expect((await net.send({ url: USER, method: 'GET', token: TOKEN })).status).toBe(200);
		expect(slept).toEqual([7000]);
	});

	it('waits out a short secondary limit (403 or 429 with retry-after) and tries again', async () => {
		for (const status of [403, 429] as const) {
			const { gh, net, slept } = setup();
			gh.rateLimited({ endpoint: 'user', status, retryAfter: 30 });
			const t0 = gh.clock.now();
			expect((await net.send({ url: USER, method: 'GET', token: TOKEN })).status).toBe(200);
			expect(slept).toEqual([30_000]);
			expect(gh.clock.now() - t0).toBeGreaterThanOrEqual(30_000);
		}
	});

	it('a 403 that names a secondary limit without retry-after waits a minute', async () => {
		const { gh, net, slept } = setup();
		gh.failNext({
			endpoint: 'user',
			status: 403,
			body: { message: 'You have exceeded a secondary rate limit.' },
		});
		expect((await net.send({ url: USER, method: 'GET', token: TOKEN })).status).toBe(200);
		expect(slept).toEqual([60_000]);
	});

	it('waits at most 60 s for secondary limits in one call, in all (review item 4)', async () => {
		const { gh, net, slept } = setup();
		gh.rateLimited({ endpoint: 'user', retryAfter: 30, times: 3 });
		expect(await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN }))).toEqual({
			kind: 'rate-limited',
			retryAfterMs: 30_000,
			detail: 'net: secondary rate limit',
		});
		expect(slept).toEqual([30_000, 30_000]);
	});

	it('a request may ask for no retry at all', async () => {
		const { gh, net, slept } = setup();
		gh.failNext({ endpoint: 'user', status: 502 });
		expect(
			(await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN, retries: 0 }))).kind,
		).toBe('server');
		expect(gh.requestsOf('user')).toHaveLength(1);
		expect(slept).toEqual([]);
	});

	it('a long secondary limit is rate-limited with its retry-after', async () => {
		const { gh, net, slept } = setup();
		gh.rateLimited({ endpoint: 'user', status: 429, retryAfter: 600 });
		expect(await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN }))).toEqual({
			kind: 'rate-limited',
			retryAfterMs: 600_000,
			detail: 'net: secondary rate limit',
		});
		expect(slept).toEqual([]);
	});

	it('the primary limit is rate-limited at once, until x-ratelimit-reset', async () => {
		const { gh, net, slept } = setup();
		gh.exhaustRateLimit(TOKEN);
		const e = await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN }));
		// The fake's window resets an hour after it opened; x-ratelimit-reset is in seconds.
		expect(e).toEqual({ kind: 'rate-limited', retryAfterMs: 3_600_000, detail: 'net: rate limit' });
		expect(gh.requests[0]!.status).toBe(403);
		expect(slept).toEqual([]);
		// After the reset the window is open again; a primary 403 later says when it resets.
		gh.clock.advance(3_600_000);
		expect((await net.send({ url: USER, method: 'GET', token: TOKEN })).status).toBe(200);
		gh.clock.advance(1_000);
		gh.rateLimited({ endpoint: 'user' });
		expect(
			await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN })),
		).toMatchObject({
			kind: 'rate-limited',
			retryAfterMs: 3_600_000,
		});
	});

	it('returns any other status to the caller: 304, 401, a plain 403, 404, 422', async () => {
		const { gh, net } = setup();
		for (const status of [401, 403, 404, 409, 422]) {
			gh.failNext({ endpoint: 'user', status });
			expect((await net.send({ url: USER, method: 'GET', token: TOKEN })).status).toBe(status);
		}
	});
});

describe('redirects, abort, logs', () => {
	it('does not follow a redirect: not-found', async () => {
		const redirect: Fetch = async () =>
			new Response(null, { status: 301, headers: { location: 'https://elsewhere.test/x' } });
		const { net } = setup({ fetch: redirect });
		expect((await storageErrorOf(net.send({ url: USER, method: 'GET', token: TOKEN }))).kind).toBe(
			'not-found',
		);
	});

	it('rejects with the signal reason, before, during a request and during a wait', async () => {
		const { gh, net } = setup();
		const before = new AbortController();
		before.abort(new Error('stop before'));
		expect(
			await rejection(net.send({ url: USER, method: 'GET', token: TOKEN, signal: before.signal })),
		).toEqual(new Error('stop before'));

		const during = new AbortController();
		const hold = gh.hold({ endpoint: 'user' });
		const p = rejection(
			net.send({ url: USER, method: 'GET', token: TOKEN, signal: during.signal }),
		);
		await hold.arrived;
		during.abort(new Error('stop during'));
		// The fake does not watch the signal: net.ts stops waiting for it all the same.
		expect(await p).toEqual(new Error('stop during'));
		hold.release();

		const waiting = new AbortController();
		gh.failNext({ endpoint: 'user', status: 500 });
		const slow = setup({
			fetch: (i, init) => gh.fetch(i, init),
			sleep: (_ms, signal) =>
				new Promise((_r, rej) => {
					signal?.addEventListener('abort', () => rej(signal.reason));
					queueMicrotask(() => waiting.abort(new Error('stop waiting')));
				}),
		});
		expect(
			await rejection(
				slow.net.send({ url: USER, method: 'GET', token: TOKEN, signal: waiting.signal }),
			),
		).toEqual(new Error('stop waiting'));
	});

	it('bypasses the HTTP cache for a fresh request', async () => {
		const { net, inits } = setup();
		await net.send({ url: USER, method: 'GET', token: TOKEN, fresh: true });
		expect(inits[0]?.cache).toBe('no-store');
	});

	it('logs method, path and status, never a token or a query', async () => {
		const { gh, net, logs } = setup();
		gh.failNext({ endpoint: 'userRepos', status: 502 });
		await net.send({
			url: `${GITHUB_API_ORIGIN}/user/repos?per_page=100`,
			method: 'GET',
			token: TOKEN,
		});
		expect(logs).toEqual(['GET /user/repos 502', 'GET /user/repos 200']);
	});

	it('no failure carries the token, whatever went wrong', async () => {
		const errors: unknown[] = [];
		const cases: ((s: ReturnType<typeof setup>) => void)[] = [
			(s) => s.gh.setOffline(true),
			(s) => s.gh.failNext({ endpoint: 'user', status: 500, times: 9 }),
			(s) => s.gh.rateLimited({ endpoint: 'user', retryAfter: 900 }),
			(s) => s.gh.exhaustRateLimit(TOKEN),
		];
		for (const arrange of cases) {
			const s = setup();
			arrange(s);
			errors.push(await rejection(s.net.send({ url: USER, method: 'GET', token: TOKEN })));
			for (const l of s.logs) expect(l).not.toContain(TOKEN);
			for (const r of s.gh.requests) expect(r.url).not.toContain(TOKEN);
		}
		const s = setup();
		errors.push(
			await rejection(s.net.send({ url: 'https://example.org/', method: 'GET', token: TOKEN })),
		);
		expect(errors).toHaveLength(5);
		errors.forEach(clean);
	});
});
