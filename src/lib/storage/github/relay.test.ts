// SPDX-License-Identifier: GPL-2.0-or-later
// The relayed sign-in calls (relay.ts; endpoints.ts SIGN_IN_RELAY): to the relay only, never with a
// token; GitHub's error codes read; anything else is server; no relay is unsupported.
import { describe, expect, it } from 'vitest';
import { FakeGitHub } from '../../../../tests/fakes/github';
import { createNet } from '../net';
import { isStorageFailure } from '../types';
import { expiries, relayCall, tokenReply } from './relay';

function setup() {
	const gh = new FakeGitHub();
	const net = createNet({ fetch: gh.fetch, relayOrigin: gh.relayOrigin, online: () => true });
	return { gh, net, app: { relayOrigin: gh.relayOrigin, clientId: gh.clientId } };
}

describe('relayCall', () => {
	it('posts JSON to the relay path, without Authorization', async () => {
		const { gh, net, app } = setup();
		const r = (await relayCall(net, app, 'deviceCode', { client_id: gh.clientId })) as {
			user_code: string;
		};
		expect(r.user_code).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
		const rec = gh.requestsOf('deviceCode')[0]!;
		expect(rec.method).toBe('POST');
		expect(rec.url).toBe(`${gh.relayOrigin}/github/login/device/code`);
		expect(rec.headers['authorization']).toBeUndefined();
		expect(rec.headers['content-type']).toBe('application/json');
		expect(rec.body).toEqual({ client_id: gh.clientId });
	});

	it('is unsupported without a relay, and server when the relay answers another status', async () => {
		const { gh, net, app } = setup();
		await expect(relayCall(net, null, 'deviceCode', {})).rejects.toMatchObject({
			error: { kind: 'unsupported' },
		});
		gh.failNext({ endpoint: 'deviceCode', status: 404 });
		const e = await relayCall(net, app, 'deviceCode', {}).catch((x: unknown) => x);
		expect(isStorageFailure(e) && e.error).toMatchObject({ kind: 'server' });
	});
});

describe('tokenReply', () => {
	it('reads the tokens, dropping fields of the wrong type', () => {
		expect(
			tokenReply({
				access_token: 'a',
				refresh_token: 'r',
				expires_in: 28800,
				refresh_token_expires_in: 'soon',
				token_type: 'bearer',
			}),
		).toEqual({ access_token: 'a', refresh_token: 'r', expires_in: 28800 });
	});

	it('reads GitHub’s error codes, with the slow_down interval', () => {
		expect(tokenReply({ error: 'slow_down', interval: 10 })).toEqual({
			error: 'slow_down',
			interval: 10,
		});
		expect(tokenReply({ error: 'authorization_pending' })).toEqual({
			error: 'authorization_pending',
		});
	});

	it('anything else is server', () => {
		for (const bad of [null, {}, { error: 'nope' }, { access_token: '' }, 'text']) {
			expect(() => tokenReply(bad)).toThrow(/relay answered without tokens/);
		}
	});

	it('expiries are absolute', () => {
		expect(
			expiries({ access_token: 'a', expires_in: 10, refresh_token_expires_in: 20 }, 1000),
		).toEqual({
			expiresAt: 11_000,
			refreshExpiresAt: 21_000,
		});
		expect(expiries({ access_token: 'a' }, 1000)).toEqual({
			expiresAt: null,
			refreshExpiresAt: null,
		});
	});
});
