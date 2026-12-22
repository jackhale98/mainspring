// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The two sign-in calls the worker relays (endpoints.ts `SIGN_IN_RELAY`), as GitHub's device flow
 * answers them: a device code, then polls that say `authorization_pending`, `slow_down`,
 * `expired_token`, `access_denied` or hand over the tokens; and the refresh grant. GitHub answers
 * 200 with `{ error }` for every failure, and so does this.
 *
 * Tests steer it with `approve`, `deny`, `expire` and `script` (the fake's `device` property).
 */
import { createHash } from 'node:crypto';
import type {
	AccessTokenResponse,
	DeviceCodeResponse,
} from '../../../src/lib/storage/github/schemas';
import { DEVICE_VERIFICATION_URL } from '../../../src/lib/storage/github/endpoints';

export type DeviceOutcome = 'pending' | 'slow_down' | 'expired' | 'denied' | 'success';

/** Who the approved device flow signs in as, and what the app token may do. */
export interface Approval {
	readonly login?: string;
	readonly contents?: 'read' | 'write';
	readonly issues?: 'none' | 'read' | 'write';
	/** `'all'` (default) or the `owner/name` of the repositories the installation selected. */
	readonly repos?: 'all' | readonly string[];
	/** Seconds until the access token expires (default 8 h); `null` for never. */
	readonly expiresIn?: number | null;
}

export interface MintedToken {
	readonly access_token: string;
	readonly refresh_token: string;
	readonly expires_in: number | null;
}

export interface DeviceFlow {
	readonly deviceCode: string;
	readonly userCode: string;
	readonly expiresAt: number;
	interval: number;
	lastPoll: number | null;
	state: 'pending' | 'approved' | 'denied' | 'expired' | 'done';
	approval: Approval | null;
}

export interface DeviceDeps {
	now(): number;
	readonly clientId: string;
	/** Reject polls that come before `interval` seconds with `slow_down`, as GitHub does. */
	readonly enforceInterval: boolean;
	mint(approval: Approval): MintedToken;
	/** A new token for a refresh token not used before; null for an unknown or used one. */
	refresh(refreshToken: string): MintedToken | null;
}

const ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';

function userCodeOf(n: number): string {
	let s = '';
	let v = n;
	for (let i = 0; i < 8; i++) {
		s = ALPHABET.charAt(v % ALPHABET.length) + s;
		v = Math.floor(v / ALPHABET.length);
	}
	return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export class DeviceFlows {
	readonly flows: DeviceFlow[] = [];
	/** The relay holds the client secret: the web flow works (web-flow.ts). */
	web = false;
	private readonly codes = new Map<string, { challenge: string; uri: string; as: Approval }>();
	private readonly queue: DeviceOutcome[] = [];

	constructor(private readonly deps: DeviceDeps) {}

	/** The most recent flow still waiting, or the most recent one. */
	private pick(userCode?: string): DeviceFlow {
		const f = userCode
			? this.flows.find((x) => x.userCode === userCode)
			: ([...this.flows].reverse().find((x) => x.state === 'pending') ?? this.flows.at(-1));
		if (!f) throw new Error('fake GitHub: no device flow was started');
		return f;
	}

	/** The user typed the code on github.com and approved: the next poll gets the tokens. */
	approve(opts: Approval & { userCode?: string } = {}): string {
		const { userCode, ...approval } = opts;
		const f = this.pick(userCode);
		f.state = 'approved';
		f.approval = approval;
		return f.userCode;
	}
	deny(userCode?: string): void {
		this.pick(userCode).state = 'denied';
	}
	expire(userCode?: string): void {
		this.pick(userCode).state = 'expired';
	}
	/** The answers of the next polls, in order, whatever the flow's state; then the flow decides. */
	script(...outcomes: DeviceOutcome[]): void {
		this.queue.push(...outcomes);
	}

	/**
	 * GitHub's web page: the person approves the address the app sent them to, and gets the address they
	 * are sent back to; with `deny`, the one GitHub uses for a refusal.
	 */
	authorize(url: string, o: Approval & { readonly deny?: boolean } = {}): string {
		const q = new URL(url).searchParams;
		const uri = q.get('redirect_uri') ?? '';
		if (q.get('client_id') !== this.deps.clientId || uri === '')
			throw new Error('fake GitHub: 404');
		const back = new URL(uri);
		back.searchParams.set('state', q.get('state') ?? '');
		const { deny, ...as } = o;
		if (deny) back.searchParams.set('error', 'access_denied');
		else {
			const code = createHash('sha1').update(`web-${this.codes.size}`).digest('hex').slice(0, 20);
			this.codes.set(code, { challenge: q.get('code_challenge') ?? '', uri, as });
			back.searchParams.set('code', code);
		}
		return back.href;
	}

	private exchange(body: Record<string, unknown>): AccessTokenResponse | { error: string } {
		if (!this.web) return { error: 'incorrect_client_credentials' };
		const code = String(body['code']);
		const c = this.codes.get(code);
		this.codes.delete(code);
		const hash = createHash('sha256').update(String(body['code_verifier'])).digest('base64url');
		if (!c || c.challenge !== hash) return { error: 'bad_verification_code' };
		if (c.uri !== body['redirect_uri']) return { error: 'redirect_uri_mismatch' };
		return this.response(this.deps.mint(c.as));
	}

	code(body: Record<string, unknown>): DeviceCodeResponse | { error: string } {
		if (body['client_id'] !== this.deps.clientId) return { error: 'incorrect_client_credentials' };
		const n = this.flows.length + 1;
		const flow: DeviceFlow = {
			deviceCode: createHash('sha1').update(`device-${n}`).digest('hex'),
			userCode: userCodeOf(n),
			expiresAt: this.deps.now() + 900_000,
			interval: 5,
			lastPoll: null,
			state: 'pending',
			approval: null,
		};
		this.flows.push(flow);
		return {
			device_code: flow.deviceCode,
			user_code: flow.userCode,
			verification_uri: DEVICE_VERIFICATION_URL,
			expires_in: 900,
			interval: flow.interval,
		};
	}

	token(body: Record<string, unknown>): AccessTokenResponse | { error: string; interval?: number } {
		if (body['client_id'] !== this.deps.clientId) return { error: 'incorrect_client_credentials' };
		const grant = body['grant_type'];
		if (body['code'] !== undefined) return this.exchange(body);
		if (grant === 'refresh_token') {
			const rt = body['refresh_token'];
			const minted = typeof rt === 'string' ? this.deps.refresh(rt) : null;
			return minted ? this.response(minted) : { error: 'bad_refresh_token' };
		}
		if (grant !== 'urn:ietf:params:oauth:grant-type:device_code') {
			return { error: 'unsupported_grant_type' };
		}
		const flow = this.flows.find((f) => f.deviceCode === body['device_code']);
		if (!flow || flow.state === 'done') return { error: 'incorrect_device_code' };
		const now = this.deps.now();
		const tooFast =
			this.deps.enforceInterval &&
			flow.lastPoll !== null &&
			now - flow.lastPoll < flow.interval * 1000;
		flow.lastPoll = now;

		const scripted = this.queue.shift();
		if (scripted === 'slow_down' || (scripted === undefined && tooFast)) {
			flow.interval += 5;
			return { error: 'slow_down', interval: flow.interval };
		}
		if (scripted === 'pending') return { error: 'authorization_pending' };
		if (scripted === 'expired') return { error: 'expired_token' };
		if (scripted === 'denied') return { error: 'access_denied' };
		if (scripted === 'success' && flow.state !== 'approved')
			this.approve({ userCode: flow.userCode });

		if (flow.state === 'expired' || now >= flow.expiresAt) return { error: 'expired_token' };
		if (flow.state === 'denied') return { error: 'access_denied' };
		if (flow.state !== 'approved') return { error: 'authorization_pending' };
		flow.state = 'done';
		return this.response(this.deps.mint(flow.approval ?? {}));
	}

	private response(m: MintedToken): AccessTokenResponse {
		return {
			access_token: m.access_token,
			token_type: 'bearer',
			...(m.expires_in === null ? {} : { expires_in: m.expires_in }),
			refresh_token: m.refresh_token,
			refresh_token_expires_in: 15_811_200,
		};
	}
}
