// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The GitHub App's web flow with PKCE (phase-4.md 45; ADR-0019 #2, amended 2026-12-22): the page goes
 * to GitHub, the person approves there, and GitHub sends them back with a code, which the sign-in relay
 * exchanges for the tokens, adding the client secret that only it has.
 *
 * - **Only where the relay can.** `webFlowReady` asks the relay whether it holds the secret. No, an
 *   older relay or no answer means the device flow (device-flow.ts), which needs none.
 * - **PKCE and `state`.** Both are random per sign-in and stay in this tab (state/sign-in-return.ts); the
 *   address carries only the verifier's SHA-256. A code read by someone else is worth nothing without
 *   the verifier, and an answer whose `state` is not ours is never exchanged.
 * - **The exchange is sent once** (`retries: 0`): a code works once, so a second try could only be refused.
 */
import type { AccountInfo } from '../store-types';
import { isStorageFailure, storageError, type StorageError } from '../types';
import type { GitHubAppConfig } from './config';
import { keepTokens, type DeviceDeps } from './device-flow';
import { AUTHORIZE_URL } from './endpoints';
import type { Net } from '../net';
import { failure, relayCall, tokenReply } from './relay';

export interface WebStart {
	/** Where the page goes: GitHub's own page. */
	readonly url: string;
	readonly state: string;
	readonly verifier: string;
}

export interface WebStartOptions {
	/** The app's own page, exactly as the GitHub App lists it ("Callback URL"). */
	readonly redirectUri: string;
	/** Let the person choose the account, where GitHub knows several or another than the one wanted. */
	readonly choose?: boolean;
	/** The account that has to sign in (Reconnect). */
	readonly login?: string | null;
}

export interface WebFinish {
	readonly code: string;
	readonly verifier: string;
	readonly redirectUri: string;
	readonly keep: 'device' | 'session';
	readonly signal?: AbortSignal;
}

export type WebOutcome =
	| { readonly status: 'signed-in'; readonly account: AccountInfo }
	/** The code is spent or too old (GitHub gives it 10 minutes): start again. */
	| { readonly status: 'expired' }
	| { readonly status: 'failed'; readonly error: StorageError };

/** A relay that does not answer soon is not waited for: a code can be used at once. */
const WAYS_MS = 8_000;

/** Whether the relay can finish a web sign-in; false when it does not say so (module comment). */
export async function webFlowReady(net: Net, app: GitHubAppConfig | null): Promise<boolean> {
	if (!app) return false;
	try {
		const r = await relayCall(
			net,
			app,
			'ways',
			{ client_id: app.clientId },
			AbortSignal.timeout(WAYS_MS),
			{
				retries: 0,
			},
		);
		return typeof r === 'object' && r !== null && (r as Record<string, unknown>)['web'] === true;
	} catch {
		return false;
	}
}

const base64url = (b: Uint8Array): string =>
	btoa(String.fromCharCode(...b))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replace(/=+$/, '');

const random = (): string => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** A new sign-in: GitHub's address, and what this tab keeps to finish it. */
export async function startWebFlow(
	app: GitHubAppConfig | null,
	o: WebStartOptions,
): Promise<WebStart> {
	if (!app) throw failure('unsupported', 'github: no sign-in relay');
	const state = random();
	const verifier = random();
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
	const url = new URL(AUTHORIZE_URL);
	const q = url.searchParams;
	q.set('client_id', app.clientId);
	q.set('redirect_uri', o.redirectUri);
	q.set('state', state);
	q.set('code_challenge', base64url(new Uint8Array(hash)));
	q.set('code_challenge_method', 'S256');
	if (o.login) q.set('login', o.login);
	if (o.choose) q.set('prompt', 'select_account');
	return { url: url.href, state, verifier };
}

/** Exchanges the code GitHub sent the person back with; rejects only with `signal.reason`. */
export async function finishWebFlow(d: DeviceDeps, o: WebFinish): Promise<WebOutcome> {
	const app = d.app;
	try {
		const reply = tokenReply(
			await relayCall(
				d.net,
				app,
				'accessToken',
				{
					client_id: app?.clientId ?? '',
					code: o.code,
					code_verifier: o.verifier,
					redirect_uri: o.redirectUri,
				},
				o.signal,
				{ retries: 0 },
			),
		);
		if ('error' in reply) {
			if (reply.error === 'bad_verification_code') return { status: 'expired' };
			const error = storageError('server', `github: web flow ${reply.error}`);
			return { status: 'failed', error };
		}
		return await keepTokens(d, reply, o);
	} catch (e) {
		if (o.signal?.aborted) throw o.signal.reason;
		if (isStorageFailure(e)) return { status: 'failed', error: e.error };
		throw e;
	}
}
