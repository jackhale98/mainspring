// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The sign-in calls of the worker (endpoints.ts `SIGN_IN_RELAY`; phase-4.md 7.3 option B):
 * a device code, an access token (an exchange of either flow, or a refresh) and `ways`. All are `POST`
 * with a JSON body to the configured relay (config.ts) through net.ts, which sends them there and
 * nowhere else, never with a token of ours. GitHub answers 200 with the tokens or `{ error }`; any
 * other status from the relay, or a body that is neither, is `server`. Without a relay the calls
 * are `unsupported`.
 */
import type { Net } from '../net';
import type { GitHubCredential } from '../store-types';
import { StorageFailure, storageError, type StorageErrorKind } from '../types';
import type { GitHubAppConfig } from './config';
import { SIGN_IN_RELAY } from './endpoints';
import type { AccessTokenError } from './schemas';

export type RelayCall = keyof typeof SIGN_IN_RELAY;

/** What the access-token call gives on success (schemas.ts `AccessTokenResponse`). */
export interface Tokens {
	readonly access_token: string;
	readonly refresh_token?: string;
	/** Seconds. */
	readonly expires_in?: number;
	/** Seconds. */
	readonly refresh_token_expires_in?: number;
}

export type TokenReply = Tokens | { readonly error: AccessTokenError; readonly interval?: number };

export const failure = (kind: StorageErrorKind, detail: string): StorageFailure =>
	new StorageFailure(storageError(kind, detail));

const KNOWN_ERRORS: readonly string[] = [
	'authorization_pending',
	'slow_down',
	'expired_token',
	'access_denied',
	'incorrect_device_code',
	'bad_verification_code',
	'redirect_uri_mismatch',
	'bad_refresh_token',
	'unsupported_grant_type',
	'incorrect_client_credentials',
	'device_flow_disabled',
] satisfies readonly AccessTokenError[];

/**
 * One relay call; its JSON body (module comment). An access-token call is sent with `retries: 0`
 * by its callers: GitHub may have carried out a refresh or a code exchange whose answer was lost,
 * and the same call again can then only be refused.
 */
export async function relayCall(
	net: Net,
	app: GitHubAppConfig | null,
	name: RelayCall,
	body: object,
	signal?: AbortSignal,
	o: { readonly retries?: number } = {},
): Promise<unknown> {
	if (!app) throw failure('unsupported', 'github: no sign-in relay');
	const r = await net.send({
		url: `${app.relayOrigin}${SIGN_IN_RELAY[name].path}`,
		method: SIGN_IN_RELAY[name].method,
		body,
		...(signal ? { signal } : {}),
		...(o.retries === undefined ? {} : { retries: o.retries }),
	});
	if (r.status !== 200) throw failure('server', `github: relay ${name} ${r.status}`);
	return r.json;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** An access-token reply: the tokens, or GitHub's error code (anything else is `server`). */
export function tokenReply(json: unknown): TokenReply {
	const o = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : null;
	const access = o?.['access_token'];
	if (typeof access === 'string' && access !== '') {
		const refresh = o?.['refresh_token'];
		const expires = o?.['expires_in'];
		const refreshExpires = o?.['refresh_token_expires_in'];
		return {
			access_token: access,
			...(typeof refresh === 'string' && refresh !== '' ? { refresh_token: refresh } : {}),
			...(num(expires) ? { expires_in: expires } : {}),
			...(num(refreshExpires) ? { refresh_token_expires_in: refreshExpires } : {}),
		};
	}
	const error = o?.['error'];
	if (typeof error === 'string' && KNOWN_ERRORS.includes(error)) {
		const interval = o?.['interval'];
		return { error: error as AccessTokenError, ...(num(interval) ? { interval } : {}) };
	}
	throw failure('server', 'github: relay answered without tokens');
}

/** The expiry fields of a credential made from `t` at `at` (ms since the epoch). */
export function expiries(
	t: Tokens,
	at: number,
): Pick<GitHubCredential, 'expiresAt' | 'refreshExpiresAt'> {
	return {
		expiresAt: t.expires_in === undefined ? null : at + t.expires_in * 1000,
		refreshExpiresAt:
			t.refresh_token_expires_in === undefined ? null : at + t.refresh_token_expires_in * 1000,
	};
}
