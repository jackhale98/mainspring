// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The GitHub App's device flow through the sign-in relay (phase-4.md 7.3 option B, 18.2;
 * ADR-0019 #2): a code from the relay, which the user types at github.com/login/device, then a
 * poll until GitHub says yes, no, or the code has expired.
 *
 * - **Polling.** Every `interval` seconds (GitHub's; at least 1). `authorization_pending` goes on.
 *   `slow_down` adds 5 s, or takes the interval GitHub gives when that is longer. `expired_token`, or the code's
 *   time running out, is `expired`; `access_denied` is `denied`. A network failure, a 5xx or a rate
 *   limit while polling waits for the next poll (a phone may be in another app, approving); any
 *   other answer is `failed`.
 * - **Success.** `GET /user` with the new token names the account; the access and refresh tokens
 *   are kept with their expiry, on the device or for the session (`keep`).
 * - **The address shown** is always `DEVICE_VERIFICATION_URL`, whatever the relay says, so a
 *   relay cannot send the user elsewhere.
 * - Without a relay (config.ts) it cannot start: `unsupported`.
 */
import type { Net } from '../net';
import type { AccountInfo, CredentialStore, GitHubCredential } from '../store-types';
import { isStorageFailure, storageError, type StorageError } from '../types';
import type { GitHubApi } from './api';
import type { GitHubAppConfig } from './config';
import { DEVICE_VERIFICATION_URL } from './endpoints';
import { expiries, failure, relayCall, tokenReply, type Tokens } from './relay';

export type DeviceOutcome =
	| { readonly status: 'signed-in'; readonly account: AccountInfo }
	| { readonly status: 'expired' }
	| { readonly status: 'denied' }
	| { readonly status: 'failed'; readonly error: StorageError };

export interface DeviceWait {
	readonly keep: 'device' | 'session';
	readonly signal?: AbortSignal;
	/** Each poll's answer while it waits. */
	readonly onState?: (s: 'pending' | 'slow-down') => void;
}

export interface DeviceFlow {
	/** The code the user types at `verificationUri`. */
	readonly userCode: string;
	readonly verificationUri: string;
	/** When the code stops working, ms since the epoch. */
	readonly expiresAt: number;
	/** Polls until approved, denied or expired (module comment); rejects only with `signal.reason`. */
	wait(o: DeviceWait): Promise<DeviceOutcome>;
}

export interface DeviceDeps {
	readonly net: Net;
	readonly api: GitHubApi;
	readonly store: CredentialStore;
	readonly app: GitHubAppConfig | null;
	readonly now: () => number;
	readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const TRANSIENT: readonly string[] = ['offline', 'server', 'rate-limited'];

/** Asks the relay for a code; rejects with `StorageFailure` (`unsupported` without a relay). */
export async function startDeviceFlow(d: DeviceDeps, signal?: AbortSignal): Promise<DeviceFlow> {
	const app = d.app;
	if (!app) throw failure('unsupported', 'github: no sign-in relay');
	const r = (await relayCall(
		d.net,
		app,
		'deviceCode',
		{ client_id: app.clientId },
		signal,
	)) as Record<string, unknown> | null;
	const deviceCode = r?.['device_code'];
	const userCode = r?.['user_code'];
	const expiresIn = r?.['expires_in'];
	const interval0 = r?.['interval'];
	if (
		typeof deviceCode !== 'string' ||
		deviceCode === '' ||
		typeof userCode !== 'string' ||
		!/^[A-Z0-9-]{4,20}$/.test(userCode) ||
		typeof expiresIn !== 'number' ||
		typeof interval0 !== 'number'
	) {
		throw failure('server', 'github: relay answered without a device code');
	}
	const expiresAt = d.now() + expiresIn * 1000;
	// Narrowed above; the closure below needs them as constants of their types.
	const cfg: GitHubAppConfig = app;
	const code: string = deviceCode;
	const first: number = interval0;

	async function wait(w: DeviceWait): Promise<DeviceOutcome> {
		let interval = Math.max(1, first);
		for (;;) {
			if (d.now() >= expiresAt) return { status: 'expired' };
			await d.sleep(interval * 1000, w.signal);
			let json: unknown;
			try {
				json = await relayCall(
					d.net,
					cfg,
					'accessToken',
					{ client_id: cfg.clientId, device_code: code, grant_type: GRANT },
					w.signal,
					{ retries: 0 }, // the loop polls again; a resent exchange could only be refused
				);
			} catch (e) {
				if (w.signal?.aborted) throw w.signal.reason;
				if (!isStorageFailure(e)) throw e;
				if (!TRANSIENT.includes(e.error.kind)) return { status: 'failed', error: e.error };
				w.onState?.('pending');
				continue;
			}
			let reply: ReturnType<typeof tokenReply>;
			try {
				reply = tokenReply(json);
			} catch (e) {
				if (!isStorageFailure(e)) throw e;
				return { status: 'failed', error: e.error };
			}
			if (!('error' in reply)) return keepTokens(d, reply, w);
			switch (reply.error) {
				case 'authorization_pending':
					w.onState?.('pending');
					break;
				case 'slow_down':
					interval = Math.max(interval + 5, reply.interval ?? 0);
					w.onState?.('slow-down');
					break;
				case 'expired_token':
					return { status: 'expired' };
				case 'access_denied':
					return { status: 'denied' };
				default:
					return {
						status: 'failed',
						error: storageError('server', `github: device flow ${reply.error}`),
					};
			}
		}
	}

	return { userCode, verificationUri: DEVICE_VERIFICATION_URL, expiresAt, wait };
}

/** Names the account of new tokens and keeps them (either flow; web-flow.ts). */
export async function keepTokens(
	d: DeviceDeps,
	t: Tokens,
	w: Pick<DeviceWait, 'keep' | 'signal'>,
): Promise<Extract<DeviceOutcome, { status: 'signed-in' | 'failed' }>> {
	const at = d.now();
	const signal = w.signal ? { signal: w.signal } : {};
	try {
		const u = await d.api.call('user', {
			who: { token: t.access_token },
			params: {},
			allow: [401],
			...signal,
		});
		if (!u.ok)
			return { status: 'failed', error: storageError('auth', 'github: new token refused') };
		const c: GitHubCredential = {
			account: String(u.data.id),
			login: u.data.login,
			kind: 'app',
			token: t.access_token,
			refreshToken: t.refresh_token ?? null,
			...expiries(t, at),
			permissions: null,
		};
		await d.store.put(c, w.keep);
		return {
			status: 'signed-in',
			account: {
				account: c.account,
				login: c.login,
				kind: 'app',
				expiresAt: c.expiresAt,
				keep: w.keep,
			},
		};
	} catch (e) {
		if (w.signal?.aborted) throw w.signal.reason;
		if (isStorageFailure(e)) return { status: 'failed', error: e.error };
		throw e;
	}
}
